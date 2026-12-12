// The Evidence store of the worfy-image:// protocol (worfy-evidence ticket 12): the handler of
// src/main/images/protocol.ts with the store of src/main/images/stores.ts, over a Project in a
// temporary folder. worfy-image://evidence-<project label>/<epic>%2Fevidence%2F<file> serves a
// screenshot or a clip of `<epic>/evidence/` under the Project's Tickets root, up to 8 MB, a clip in
// ranges (206 and Content-Range) so a <video> can seek; a file over 8 MB is a 413. Everything else is
// a 404: `..` in any spelling, a symlink on any step (the file, a folder on the way, the Tickets root),
// a file of the Tickets root outside `evidence/`, a .mov, another Project, a layout that could not be
// read, a Tickets root that holds the home folder, a Linked machine's address. The other stores keep
// their answers: no clip, no Range, a file over the limit a 404.
import { mkdirSync, mkdtempSync, realpathSync, renameSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  EVIDENCE_FILE_LIMIT_BYTES,
  EVIDENCE_FILE_PATTERN,
  evidenceFileUrl,
  evidenceImagesStore,
  IMAGE_SCHEME,
  IMAGE_VERSION_PARAM,
  IMAGE_WIDTH_PARAM,
  MAX_PICTURE_WIDTH,
  parseImageHost,
  pictureAtWidth,
  TILE_PICTURE_WIDTH,
} from '../../src/shared/images'
import { imagesFile } from '../../src/shared/ipc/images'
import type { ImageFileOptions, MediaFile } from '../../src/main/images/protocol'
import { removeTestTree } from '../remove'

// The app's own stores (appImageStore, appSharedImageStore, the images.file handler) over the Projects of this test.
const app = vi.hoisted(() => ({ scratch: '', ids: [] as string[] }))
vi.mock('../../src/main/projects/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/projects/store')>()),
  projectStore: () => ({
    list: () => app.ids.map((id) => ({ id })),
    get: (id: string) => ({ id, path: `${app.scratch}/${id}` }),
    dataDir: (id: string) => `${app.scratch}/data/${id}`,
  }),
}))
vi.mock('../../src/main/workflow/folder', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/main/workflow/folder')>()
  return { ...actual, projectLayouts: () => ({ get: async (root: string) => actual.fullLayout(root) }) }
})
vi.mock('../../src/main/storage/paths', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../src/main/storage/paths')>()), dataRoot: () => `${app.scratch}/data` }))

vi.mock('electron', () => ({
  protocol: { registerSchemesAsPrivileged: () => undefined, handle: () => undefined },
  app: { on: () => undefined, getPath: () => tmpdir() },
  BrowserWindow: { getAllWindows: () => [] },
  dialog: {},
  shell: {},
  session: {},
}))

const { byteRange, createImageHandler, EVIDENCE_CONTENT_TYPES, findImageFile, imageStatus, PICTURE_COPY_CACHE, RENDITIONS_KEPT_BYTES, resolveImageFile } = await import('../../src/main/images/protocol')
const { appImageStore, appSharedImageStore, evidenceImageStore } = await import('../../src/main/images/stores')
const { fullLayout } = await import('../../src/main/workflow/folder')
type ProjectLayout = ReturnType<typeof fullLayout>

const DEMO = 'demo-0a1b2c3d'
const OTHER = 'other-0b1c2d3e'
const MACHINE = '0123456789abcdef0123456789abcdef'
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 5)])
/** 300 bytes, each its own offset modulo 256: a range is checked by its bytes. */
const CLIP = Buffer.from(Array.from({ length: 300 }, (_, at) => at % 256))

let scratch: string
let root: string
let tickets: string
let layouts: Map<string, ProjectLayout | Error>
let handle: ReturnType<typeof createImageHandler>

const projects = (ids: readonly string[] = [DEMO, OTHER]) => ({
  ids: () => ids,
  rootOf: (id: string) => join(scratch, id),
  layoutOf: async (path: string) => {
    const layout = layouts.get(path) ?? fullLayout(path)
    if (layout instanceof Error) throw layout
    return layout
  },
  places: { home: join(scratch, 'home') },
})

const address = (relPath: string, projectId = DEMO) => evidenceFileUrl(projectId, relPath, null)!
const raw = (name: string) => `${IMAGE_SCHEME}://${evidenceImagesStore(DEMO)}/${name}`
const get = (url: string, range?: string) => handle({ url, method: 'GET', headers: new Headers(range === undefined ? {} : { Range: range }) })
const status = async (url: string) => (await get(url)).status

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-evidence-image-protocol-')))
  app.scratch = scratch
  app.ids = [DEMO]
  root = join(scratch, DEMO)
  tickets = join(root, '.scratch')
  mkdirSync(join(tickets, 'demo', 'evidence', 'sub'), { recursive: true })
  mkdirSync(join(tickets, 'demo', 'issues'), { recursive: true })
  mkdirSync(join(scratch, 'home'))
  mkdirSync(join(scratch, 'outside'))
  writeFileSync(join(tickets, 'demo', 'evidence', '12-shot.png'), PNG)
  writeFileSync(join(tickets, 'demo', 'evidence', '12-clip.webm'), CLIP)
  writeFileSync(join(tickets, 'demo', 'evidence', 'sub', 'deep.mp4'), CLIP)
  writeFileSync(join(tickets, 'demo', 'evidence', '12-clip.mov'), CLIP)
  writeFileSync(join(tickets, 'demo', 'issues', '12-shot.png'), PNG)
  writeFileSync(join(tickets, 'demo', 'spec.png'), PNG)
  writeFileSync(join(scratch, 'outside', 'secret.png'), PNG)
  layouts = new Map()
  handle = createImageHandler((store) => evidenceImageStore(store, projects()))
})

afterEach(() => {
  removeTestTree(scratch)
})

describe('worfy-image://evidence-<project label>/', () => {
  it('serves a screenshot of <epic>/evidence/ by the address evidenceFileUrl builds, as a png', async () => {
    const url = address('demo/evidence/12-shot.png')
    expect(url).toBe('worfy-image://evidence-0a1b2c3d/demo%2Fevidence%2F12-shot.png')
    expect(parseImageHost(new URL(url).hostname)).toEqual({ store: 'evidence-0a1b2c3d', machineLabel: null })
    const response = await get(url)
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('image/png')
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(response.headers.get('Content-Security-Policy')).toBe("default-src 'none'")
    expect(Buffer.from(await response.arrayBuffer())).toEqual(PNG)
  })

  it('serves a webm and an mp4, in a folder below evidence/ too, whole with Accept-Ranges', async () => {
    const webm = await get(address('demo/evidence/12-clip.webm'))
    expect([webm.status, webm.headers.get('Content-Type'), webm.headers.get('Accept-Ranges'), webm.headers.get('Content-Length')]).toEqual([200, 'video/webm', 'bytes', '300'])
    expect(Buffer.from(await webm.arrayBuffer())).toEqual(CLIP)
    const mp4 = await get(address('demo/evidence/sub/deep.mp4'))
    expect([mp4.status, mp4.headers.get('Content-Type')]).toEqual([200, 'video/mp4'])
    expect(EVIDENCE_CONTENT_TYPES['.mov']).toBeUndefined()
  })

  it('answers Range: bytes=0-99 with 206, Content-Range and those bytes; the other forms of one range too', async () => {
    const first = await get(address('demo/evidence/12-clip.webm'), 'bytes=0-99')
    expect([first.status, first.headers.get('Content-Range'), first.headers.get('Content-Length'), first.headers.get('Content-Type')]).toEqual([206, 'bytes 0-99/300', '100', 'video/webm'])
    expect(Buffer.from(await first.arrayBuffer())).toEqual(CLIP.subarray(0, 100))
    const tail = await get(address('demo/evidence/12-clip.webm'), 'bytes=250-')
    expect([tail.status, tail.headers.get('Content-Range')]).toEqual([206, 'bytes 250-299/300'])
    expect(Buffer.from(await tail.arrayBuffer())).toEqual(CLIP.subarray(250))
    const last = await get(address('demo/evidence/12-clip.webm'), 'bytes=-10')
    expect([last.status, last.headers.get('Content-Range')]).toEqual([206, 'bytes 290-299/300'])
    expect(Buffer.from(await last.arrayBuffer())).toEqual(CLIP.subarray(290))
    // A range past the end is a 416 that names the size; one this handler does not read gets the whole file.
    const past = await get(address('demo/evidence/12-clip.webm'), 'bytes=300-')
    expect([past.status, past.headers.get('Content-Range')]).toEqual([416, 'bytes */300'])
    const several = await get(address('demo/evidence/12-clip.webm'), 'bytes=0-1,5-6')
    expect([several.status, several.headers.get('Content-Range'), (await several.arrayBuffer()).byteLength]).toEqual([200, null, 300])
    // HEAD tells the range without the bytes.
    const head = await handle({ url: address('demo/evidence/12-clip.webm'), method: 'HEAD', headers: new Headers({ Range: 'bytes=0-99' }) })
    expect([head.status, head.headers.get('Content-Range'), (await head.arrayBuffer()).byteLength]).toEqual([206, 'bytes 0-99/300', 0])
  })

  it('reads one range of bytes the way RFC 9110 writes it', () => {
    expect(byteRange(null, 300)).toBeNull()
    expect(byteRange('bytes=0-99', 300)).toEqual({ start: 0, end: 99 })
    expect(byteRange('bytes=0-', 300)).toEqual({ start: 0, end: 299 })
    expect(byteRange('bytes=200-999', 300)).toEqual({ start: 200, end: 299 })
    expect(byteRange('bytes=-500', 300)).toEqual({ start: 0, end: 299 })
    expect(byteRange('bytes=-0', 300)).toBe('unsatisfiable')
    expect(byteRange('bytes=-5', 0)).toBe('unsatisfiable')
    expect(byteRange('bytes=300-400', 300)).toBe('unsatisfiable')
    expect(byteRange('bytes=300-', 300)).toBe('unsatisfiable')
    for (const unread of ['bytes=-', 'bytes=5-3', 'items=0-5', 'bytes=0-1,5-6', 'bytes=a-b']) expect(byteRange(unread, 300), unread).toBeNull()
  })

  it('a file over 8 MB is a 413, one of exactly 8 MB is served; images.status tells the window which', async () => {
    writeFileSync(join(tickets, 'demo', 'evidence', 'big.webm'), Buffer.alloc(EVIDENCE_FILE_LIMIT_BYTES + 1))
    writeFileSync(join(tickets, 'demo', 'evidence', 'edge.webm'), Buffer.alloc(EVIDENCE_FILE_LIMIT_BYTES))
    expect(EVIDENCE_FILE_LIMIT_BYTES).toBe(8 * 1024 * 1024)
    expect(await status(address('demo/evidence/big.webm'))).toBe(413)
    expect(await status(address('demo/evidence/edge.webm'))).toBe(200)
    expect(await imageStatus(handle, address('demo/evidence/big.webm'))).toBe('too-large')
    expect(await imageStatus(handle, address('demo/evidence/nothing.webm'))).toBe('missing')
    expect(await imageStatus(handle, address('demo/evidence/12-clip.webm'))).toBe('ok')
  })

  it('refuses .., in every spelling, a file outside evidence/, a .mov, a folder and a name the pattern refuses', async () => {
    mkdirSync(join(tickets, 'demo', 'evidence', 'folder.png'))
    const cases = [
      address('demo/evidence/../issues/12-shot.png'),
      address('../outside/secret.png'),
      raw('demo%2Fevidence%2F..%2F..%2F..%2Foutside%2Fsecret.png'),
      raw('demo%2Fevidence%2F%2E%2E%2Fspec.png'),
      raw('demo/evidence/12-shot.png'),
      raw('..%2F.scratch%2Fdemo%2Fevidence%2F12-shot.png'),
      address('demo/issues/12-shot.png'),
      address('demo/spec.png'),
      address('evidence/12-shot.png'),
      address('demo/evidence/./12-shot.png'),
      address('demo//evidence/12-shot.png'),
      address('demo\\evidence\\12-shot.png'),
      address('demo/evidence/12-clip.mov'),
      address('demo/evidence/folder.png'),
      address('demo/evidence/missing.png'),
      raw('%E0%A4%A'),
    ]
    for (const url of cases) expect(await status(url), url).toBe(404)
    for (const name of ['demo/evidence/x.png', 'demo/evidence/a/b/x.webm']) expect(EVIDENCE_FILE_PATTERN.test(name), name).toBe(true)
    for (const name of ['demo/evidence/../x.png', '../evidence/x.png', 'demo/evidence/', 'demo/evidence/c:x.png', 'demo/evidence/x\0.png']) expect(EVIDENCE_FILE_PATTERN.test(name), name).toBe(false)
  })

  it('refuses a symlink on any step: the file, a folder on the way, the epic, the Tickets root', async () => {
    const evidence = join(tickets, 'demo', 'evidence')
    symlinkSync(join(scratch, 'outside', 'secret.png'), join(evidence, 'link.png'))
    symlinkSync(join(evidence, '12-shot.png'), join(evidence, 'inside-link.png'))
    symlinkSync(join(scratch, 'outside'), join(evidence, 'linked-folder'), 'junction')
    mkdirSync(join(scratch, 'outside', 'evidence'))
    writeFileSync(join(scratch, 'outside', 'evidence', 'x.png'), PNG)
    symlinkSync(join(scratch, 'outside'), join(tickets, 'linked-epic'), 'junction')
    for (const name of ['demo/evidence/link.png', 'demo/evidence/inside-link.png', 'demo/evidence/linked-folder/secret.png', 'linked-epic/evidence/x.png']) expect(await status(address(name)), name).toBe(404)

    // The Tickets root itself a link: nothing of it is served.
    const other = join(scratch, OTHER)
    mkdirSync(other)
    symlinkSync(tickets, join(other, '.scratch'), 'junction')
    expect(await status(address('demo/evidence/12-shot.png', OTHER))).toBe(404)
    expect(await status(address('demo/evidence/12-shot.png', DEMO))).toBe(200)
  })

  it('serves the Tickets root of the layout: the Workflow folder’s in Silent mode', async () => {
    const workflow = join(scratch, 'workflow')
    mkdirSync(join(workflow, 'tickets', 'demo', 'evidence'), { recursive: true })
    writeFileSync(join(workflow, 'tickets', 'demo', 'evidence', 'silent.png'), PNG)
    layouts.set(root, { ...fullLayout(root), mode: 'silent', workflowFolder: workflow, ticketsRoot: join(workflow, 'tickets') })
    expect(await status(address('demo/evidence/silent.png'))).toBe(200)
    expect(await status(address('demo/evidence/12-shot.png'))).toBe(404)
  })

  it('serves nothing for a layout that failed or could not be read, nor for a Tickets root that holds the home folder', async () => {
    layouts.set(root, { ...fullLayout(root), failed: true })
    expect(await status(address('demo/evidence/12-shot.png'))).toBe(404)
    layouts.set(root, new Error('profile failed'))
    expect(await status(address('demo/evidence/12-shot.png'))).toBe(404)
    // A Profile that names a folder above the home folder as the Tickets root: workflowPlaces leaves it out.
    mkdirSync(join(scratch, 'demo', 'evidence'), { recursive: true })
    writeFileSync(join(scratch, 'demo', 'evidence', 'home.png'), PNG)
    layouts.set(root, { ...fullLayout(root), ticketsRoot: scratch })
    expect(await status(address('demo/evidence/home.png'))).toBe(404)
  })

  it('builds an address the window can load for a label of digits only: the label is never the last part of the host', () => {
    const url = evidenceFileUrl('demo-00000006', 'demo/evidence/12-shot.png', null)!
    expect(url).toBe('worfy-image://evidence-00000006/demo%2Fevidence%2F12-shot.png')
    // The window treats worfy-image: as a standard scheme, whose host is read as http's: an all-digit last part is an IPv4 address.
    expect(URL.canParse(url.replace(/^worfy-image:/, 'http:'))).toBe(true)
    expect(URL.canParse('http://evidence.00000006/x')).toBe(false)
  })

  it('names exactly one Project: another label, two Projects of one label and an id without a label serve nothing', async () => {
    mkdirSync(join(scratch, OTHER, '.scratch'), { recursive: true })
    expect(await evidenceImageStore('evidence-0b1c2d3e', projects())).toMatchObject({ dir: join(scratch, OTHER, '.scratch'), nested: true, media: true })
    expect(await evidenceImageStore('evidence-ffffffff', projects())).toBeNull()
    expect(await evidenceImageStore('evidence-0a1b2c3d', projects([DEMO, 'twin-0a1b2c3d']))).toBeNull()
    expect(await evidenceImageStore('canvas.0a1b2c3d', projects())).toBeNull()
    expect(evidenceImagesStore('no-label')).toBeNull()
    expect(evidenceFileUrl('no-label', 'demo/evidence/x.png', null)).toBeNull()
  })

  it('a locator that rejects is a 404', async () => {
    const failing = createImageHandler(() => Promise.reject(new Error('no layout')))
    expect((await failing({ url: address('demo/evidence/12-shot.png'), method: 'GET' })).status).toBe(404)
  })

  it('a file that cannot be opened is a 404', async () => {
    const unreadable = createImageHandler((store) => evidenceImageStore(store, projects()), { open: () => Promise.reject(new Error('EIO')) })
    expect((await unreadable({ url: address('demo/evidence/12-clip.webm'), method: 'GET' })).status).toBe(404)
  })

  it('reads from one descriptor only the bytes of the range, and closes it', async () => {
    const reads: [number, number][] = []
    let closed = 0
    const counting = createImageHandler((store) => evidenceImageStore(store, projects()), {
      open: async (path) => {
        const handle = await open(path, 'r')
        return {
          stat: (options) => handle.stat(options),
          read: (buffer, offset, length, position) => {
            reads.push([position, length])
            return handle.read(buffer, offset, length, position)
          },
          close: async () => {
            closed += 1
            await handle.close()
          },
        }
      },
    })
    const response = await counting({ url: address('demo/evidence/12-clip.webm'), method: 'GET', headers: new Headers({ Range: 'bytes=100-149' }) })
    expect([response.status, response.headers.get('Content-Range')]).toEqual([206, 'bytes 100-149/300'])
    expect(Buffer.from(await response.arrayBuffer())).toEqual(CLIP.subarray(100, 150))
    expect(reads).toEqual([[100, 50]])
    expect(closed).toBe(1)
  })

  it('serves the descriptor it checked: another file at the path since the check, one grown over 8 MB, one cut short — none is served', async () => {
    const clip = join(tickets, 'demo', 'evidence', '12-clip.webm')
    const other = statSync(join(tickets, 'demo', 'evidence', '12-shot.png'), { bigint: true })
    const swapped = createImageHandler((store) => evidenceImageStore(store, projects()), { lstat: async () => ({ dev: other.dev, ino: other.ino }) })
    expect((await swapped({ url: address('demo/evidence/12-clip.webm'), method: 'GET' })).status).toBe(404)
    // The same path and file pass the same check.
    const same = statSync(clip, { bigint: true })
    const kept = createImageHandler((store) => evidenceImageStore(store, projects()), { lstat: async () => ({ dev: same.dev, ino: same.ino }) })
    expect((await kept({ url: address('demo/evidence/12-clip.webm'), method: 'GET' })).status).toBe(200)

    const real = (path: string) => open(path, 'r')
    const grown = createImageHandler((store) => evidenceImageStore(store, projects()), {
      open: async (path) => {
        const handle = await real(path)
        return { stat: async (options) => ({ ...(await handle.stat(options)), size: BigInt(EVIDENCE_FILE_LIMIT_BYTES + 1) }), read: (...args) => handle.read(...args), close: () => handle.close() }
      },
    })
    expect((await grown({ url: address('demo/evidence/12-clip.webm'), method: 'GET' })).status).toBe(413)
    const cut = createImageHandler((store) => evidenceImageStore(store, projects()), {
      open: async (path) => {
        const handle = await real(path)
        return { stat: (options) => handle.stat(options), read: async () => ({ bytesRead: 0 }), close: () => handle.close() }
      },
    })
    expect((await cut({ url: address('demo/evidence/12-clip.webm'), method: 'GET' })).status).toBe(404)
  })

  it('tells apart two files whose 64-bit file ids differ past the 53 bits of a number, as on NTFS: another file at the path is a 404 (worfy-polish 47)', async () => {
    // An NTFS file id holds the MFT record in its low 48 bits and the record's sequence number above them: from
    // sequence 32 on it is past 2^53, where a number rounds, and two files made one after the other can read as
    // one inode. The red on the Windows CI job (runs 42145908675, 42354007348, 42483722519) was this: `swapped`
    // above served the clip with the other file's identity. Here the system answers as Node does on Windows:
    // the exact ids when asked for bigints, the rounded numbers otherwise.
    const openedId = (40n << 48n) + 1000n
    const namedId = openedId + 1n
    expect(Number(openedId)).toBe(Number(namedId))
    const system = (ino: bigint, size: number) => async (_path?: unknown, options?: { bigint?: boolean }) =>
      options?.bigint === true ? { dev: 7n, ino, size: BigInt(size) } : { dev: 7, ino: Number(ino), size }
    const ntfs = createImageHandler((store) => evidenceImageStore(store, projects()), {
      open: async (path) => {
        const handle = await open(path, 'r')
        const answer = system(openedId, (await handle.stat()).size)
        return { stat: ((options) => answer(path, options)) as MediaFile['stat'], read: (...args) => handle.read(...args), close: () => handle.close() }
      },
      lstat: system(namedId, 0) as NonNullable<ImageFileOptions['lstat']>,
    })
    expect((await ntfs({ url: address('demo/evidence/12-clip.webm'), method: 'GET' })).status).toBe(404)
  })

  it('serves a .jpeg and a .jpg as image/jpeg', async () => {
    writeFileSync(join(tickets, 'demo', 'evidence', 'shot.jpeg'), PNG)
    writeFileSync(join(tickets, 'demo', 'evidence', 'shot.jpg'), PNG)
    for (const name of ['demo/evidence/shot.jpeg', 'demo/evidence/shot.jpg']) {
      const response = await get(address(name))
      expect([response.status, response.headers.get('Content-Type')], name).toEqual([200, 'image/jpeg'])
    }
  })

  it('never leaves this Machine: a Linked machine’s address is a 404, and images.file does not take the store', async () => {
    const url = evidenceFileUrl(DEMO, 'demo/evidence/12-shot.png', MACHINE)!
    expect(parseImageHost(new URL(url).hostname)).toEqual({ store: 'evidence-0a1b2c3d', machineLabel: MACHINE })
    const asked: unknown[] = []
    const linked = createImageHandler(
      (store) => evidenceImageStore(store, projects()),
      {},
      async (request) => {
        asked.push(request)
        return { status: 'file', extension: '.png', bytes: PNG }
      },
    )
    expect((await linked({ url, method: 'GET' })).status).toBe(404)
    expect(asked).toEqual([])
    expect(imagesFile.input.safeParse({ store: 'evidence-0a1b2c3d', name: 'demo/evidence/12-shot.png' }).success).toBe(false)
  })
})

describe('the other stores keep their answers', () => {
  const store = () => ({ dir: join(tickets, 'demo', 'evidence'), names: /^[^/]+$/, limit: 200 })

  it('serve no clip, read no Range and do not tell a file over their limit', async () => {
    const plain = createImageHandler((name) => (name === 'plain' ? store() : null))
    expect((await plain({ url: `${IMAGE_SCHEME}://plain/12-clip.webm`, method: 'GET' })).status).toBe(404)
    expect(await resolveImageFile({ ...store(), limit: 1000 }, '12-clip.webm')).toBeNull()
    expect(await resolveImageFile({ ...store(), limit: 1000, media: true }, '12-clip.webm')).toBe(join(tickets, 'demo', 'evidence', '12-clip.webm'))
    const png = await plain({ url: `${IMAGE_SCHEME}://plain/12-shot.png`, method: 'GET', headers: new Headers({ Range: 'bytes=0-9' }) })
    expect([png.status, png.headers.get('Content-Range'), png.headers.get('Accept-Ranges'), (await png.arrayBuffer()).byteLength]).toEqual([200, null, null, PNG.length])
    // Over the limit: a 404, as before; the Evidence store alone says 413.
    expect(await findImageFile({ ...store(), limit: 10 }, '12-shot.png')).toBe('too-large')
    expect((await createImageHandler(() => ({ ...store(), limit: 10 }))({ url: `${IMAGE_SCHEME}://plain/12-shot.png`, method: 'GET' })).status).toBe(404)
  })

  it('take one file name only; a nested store refuses an empty, . or .. part whatever its pattern lets through', async () => {
    const any = { dir: tickets, names: /.*/, limit: 1000 }
    expect(await resolveImageFile(any, 'demo/evidence/12-shot.png')).toBeNull()
    expect(await resolveImageFile({ ...any, nested: true }, 'demo/evidence/12-shot.png')).toBe(join(tickets, 'demo', 'evidence', '12-shot.png'))
    for (const name of ['demo/evidence/../issues/12-shot.png', 'demo/./evidence/12-shot.png', 'demo//evidence/12-shot.png', 'demo\\evidence\\12-shot.png']) {
      expect(await resolveImageFile({ ...any, nested: true }, name), name).toBeNull()
    }
    // A `\` is a separator on Windows; elsewhere a file may carry it in its name, and it is still not served.
    if (process.platform !== 'win32') {
      writeFileSync(join(tickets, 'demo', 'evidence', 'back\\slash.png'), PNG)
      expect(await resolveImageFile({ ...any, nested: true }, 'demo/evidence/back\\slash.png')).toBeNull()
      expect(await resolveImageFile({ dir: join(tickets, 'demo', 'evidence'), names: /.*/, limit: 1000 }, 'back\\slash.png')).toBeNull()
    }
  })
})

describe('the stores of the app', () => {
  it('give this Machine’s window the Evidence store of a Project, and the shared stores as before', async () => {
    expect(await appImageStore('evidence-0a1b2c3d')).toMatchObject({ dir: join(scratch, DEMO, '.scratch'), nested: true, media: true, limit: EVIDENCE_FILE_LIMIT_BYTES })
    expect(await appImageStore('evidence-0b1c2d3e')).toBeNull()
    expect(await appImageStore('canvas.0a1b2c3d')).toMatchObject({ dir: join(scratch, 'data', DEMO, 'images') })
    expect(await appImageStore('attachments')).toMatchObject({ dir: join(scratch, 'data', 'attachments', 'images') })
    expect(appSharedImageStore('evidence-0a1b2c3d')).toBeNull()
    expect(appSharedImageStore('canvas.0a1b2c3d')).toMatchObject({ dir: join(scratch, 'data', DEMO, 'images') })
  })

  it('images.file, the link to another Machine, finds no Evidence store even past its input check', async () => {
    const { default: handlers } = await import('../../src/main/ipc/images')
    const handler = handlers.find(({ channel }) => channel.name === 'images.file')!
    const ask = (store: string, name: string) => (handler.handle as (input: unknown, context: unknown) => Promise<unknown>)({ store, name, offset: 0, length: 100 }, {})
    expect(await ask('evidence-0a1b2c3d', 'demo/evidence/12-shot.png')).toEqual({ status: 'missing' })
    // A Canvas image of the same Project still goes.
    mkdirSync(join(scratch, 'data', DEMO, 'images'), { recursive: true })
    writeFileSync(join(scratch, 'data', DEMO, 'images', `${'a'.repeat(32)}.png`), PNG)
    expect(await ask('canvas.0a1b2c3d', `${'a'.repeat(32)}.png`)).toMatchObject({ status: 'file' })
  })
})

describe('a tile asks its picture no wider than it shows it (worfy-polish ticket 225)', () => {
  /** A resizer that tells what it was given: `small:<width>:<bytes of the picture>`, counted. */
  const counting = () => {
    const calls: number[] = []
    const resize = (bytes: Uint8Array, width: number) => {
      calls.push(width)
      return { bytes: new Uint8Array(Buffer.from(`small:${width}:${bytes.byteLength}`)), type: 'image/png' }
    }
    return { calls, resize }
  }
  /** Opens files as the handler does, and counts the opens. */
  const opening = () => {
    const opened: string[] = []
    const open_: ImageFileOptions['open'] = async (path) => {
      opened.push(path)
      return open(path, 'r')
    }
    return { opened, open: open_ }
  }
  const at = (url: string, width: number) => `${url}?${IMAGE_WIDTH_PARAM}=${width}`

  it('answers the copy the resizer made, a png, and the picture itself without a width', async () => {
    const { calls, resize } = counting()
    const tiles = createImageHandler((store) => evidenceImageStore(store, projects()), { resize })
    const response = await tiles({ url: at(address('demo/evidence/12-shot.png'), TILE_PICTURE_WIDTH), method: 'GET' })
    expect([response.status, response.headers.get('Content-Type'), response.headers.get('X-Content-Type-Options')]).toEqual([200, 'image/png', 'nosniff'])
    expect(Buffer.from(await response.arrayBuffer()).toString()).toBe(`small:${TILE_PICTURE_WIDTH}:${PNG.length}`)
    expect(calls).toEqual([TILE_PICTURE_WIDTH])
    expect(Buffer.from(await (await tiles({ url: address('demo/evidence/12-shot.png'), method: 'GET' })).arrayBuffer())).toEqual(PNG)
  })

  it('makes the copy of a file once: the next tile of it, at once or later, reads no file and resizes nothing', async () => {
    const { calls, resize } = counting()
    const { opened, open: open_ } = opening()
    const tiles = createImageHandler((store) => evidenceImageStore(store, projects()), { resize, open: open_ })
    const url = at(address('demo/evidence/12-shot.png'), TILE_PICTURE_WIDTH)
    const answers = await Promise.all([1, 2, 3].map(() => tiles({ url, method: 'GET' })))
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200])
    expect((await tiles({ url, method: 'GET' })).status).toBe(200)
    expect(calls).toEqual([TILE_PICTURE_WIDTH])
    expect(opened).toHaveLength(1)
    // Another file at the path is another picture: its copy is made again.
    const shot = join(tickets, 'demo', 'evidence', '12-shot.png')
    writeFileSync(`${shot}.new`, Buffer.concat([PNG, Buffer.alloc(10)]))
    renameSync(`${shot}.new`, shot)
    expect(Buffer.from(await (await tiles({ url, method: 'GET' })).arrayBuffer()).toString()).toBe(`small:${TILE_PICTURE_WIDTH}:${PNG.length + 10}`)
    expect(calls).toHaveLength(2)
  })

  it('keeps the copies up to RENDITIONS_KEPT_BYTES: past it the oldest asked for is dropped and made again, the last ones stay (worfy-polish 227)', async () => {
    // Copies of about 1 MB each: 60 files are 60 MB, more than the 48 MB kept.
    const MB = 1024 * 1024
    const calls: number[] = []
    const resize = (bytes: Uint8Array) => {
      calls.push(bytes.byteLength)
      return { bytes: new Uint8Array(MB - 1), type: 'image/jpeg' }
    }
    const tiles = createImageHandler((store) => evidenceImageStore(store, projects()), { resize })
    const tile = (index: number) => at(address(`demo/evidence/kept-${index}.png`), TILE_PICTURE_WIDTH)
    for (let index = 0; index < 60; index++) writeFileSync(join(tickets, 'demo', 'evidence', `kept-${index}.png`), Buffer.concat([PNG, Buffer.alloc(index)]))
    for (let index = 0; index < 60; index++) expect((await tiles({ url: tile(index), method: 'GET' })).status).toBe(200)
    expect(calls).toHaveLength(60)
    expect(RENDITIONS_KEPT_BYTES).toBeLessThan(60 * (MB - 1))
    // The last one asked for is still kept; the first, dropped long ago, is made again.
    await tiles({ url: tile(59), method: 'GET' })
    expect(calls).toHaveLength(60)
    await tiles({ url: tile(0), method: 'GET' })
    expect(calls).toHaveLength(61)
  })

  it('makes a new copy of a file written again in place, the same inode with another size and time (worfy-polish 227)', async () => {
    const { calls, resize } = counting()
    const tiles = createImageHandler((store) => evidenceImageStore(store, projects()), { resize })
    const shot = join(tickets, 'demo', 'evidence', '12-shot.png')
    const url = at(address('demo/evidence/12-shot.png'), TILE_PICTURE_WIDTH)
    const inode = statSync(shot, { bigint: true }).ino
    expect(Buffer.from(await (await tiles({ url, method: 'GET' })).arrayBuffer()).toString()).toBe(`small:${TILE_PICTURE_WIDTH}:${PNG.length}`)
    // writeFileSync truncates and writes the same file: no rename, the inode stays.
    writeFileSync(shot, Buffer.concat([PNG, Buffer.alloc(7)]))
    utimesSync(shot, new Date(Date.now() + 5000), new Date(Date.now() + 5000))
    expect(statSync(shot, { bigint: true }).ino).toBe(inode)
    expect(Buffer.from(await (await tiles({ url, method: 'GET' })).arrayBuffer()).toString()).toBe(`small:${TILE_PICTURE_WIDTH}:${PNG.length + 7}`)
    expect(calls).toHaveLength(2)
  })

  it('refuses a file put in place by a symlink between the check and the open, with a width as without one (worfy-polish 227)', async () => {
    const { calls, resize } = counting()
    const shot = join(tickets, 'demo', 'evidence', '12-shot.png')
    // The open the handler does: just before it, the screenshot becomes a symlink to a file outside the store.
    const swapping: ImageFileOptions['open'] = async (path) => {
      renameSync(shot, `${shot}.old`)
      symlinkSync(join(scratch, 'outside', 'secret.png'), shot)
      return open(path, 'r')
    }
    const restore = () => {
      unlinkSync(shot)
      renameSync(`${shot}.old`, shot)
    }
    const tiles = createImageHandler((store) => evidenceImageStore(store, projects()), { resize, open: swapping })
    const plain = await tiles({ url: address('demo/evidence/12-shot.png'), method: 'GET' })
    restore()
    const sized = await tiles({ url: at(address('demo/evidence/12-shot.png'), TILE_PICTURE_WIDTH), method: 'GET' })
    restore()
    expect([plain.status, sized.status]).toEqual([404, 404])
    expect(calls).toEqual([])
  })

  it('makes a copy of an Evidence .jpeg and .jpg as of a .png, with the type the resizer gives (worfy-polish 227)', async () => {
    const { calls, resize } = counting()
    const tiles = createImageHandler((store) => evidenceImageStore(store, projects()), { resize: async (bytes, width) => ({ ...resize(bytes, width), type: 'image/jpeg' }) })
    writeFileSync(join(tickets, 'demo', 'evidence', 'shot.jpeg'), PNG)
    writeFileSync(join(tickets, 'demo', 'evidence', 'shot.jpg'), PNG)
    for (const name of ['demo/evidence/shot.jpeg', 'demo/evidence/shot.jpg']) {
      const response = await tiles({ url: at(address(name), TILE_PICTURE_WIDTH), method: 'GET' })
      expect([response.status, response.headers.get('Content-Type'), Buffer.from(await response.arrayBuffer()).toString()], name).toEqual([200, 'image/jpeg', `small:${TILE_PICTURE_WIDTH}:${PNG.length}`])
    }
    expect(calls).toEqual([TILE_PICTURE_WIDTH, TILE_PICTURE_WIDTH])
  })

  it('serves the picture itself when the resizer makes no copy: it is no wider, or it is no picture it reads', async () => {
    const tiles = createImageHandler((store) => evidenceImageStore(store, projects()), { resize: () => null })
    const response = await tiles({ url: at(address('demo/evidence/12-shot.png'), TILE_PICTURE_WIDTH), method: 'GET' })
    expect([response.status, response.headers.get('Content-Type')]).toEqual([200, 'image/png'])
    expect(Buffer.from(await response.arrayBuffer())).toEqual(PNG)
    const failing = createImageHandler((store) => evidenceImageStore(store, projects()), {
      resize: () => {
        throw new Error('not a picture')
      },
    })
    expect(Buffer.from(await (await failing({ url: at(address('demo/evidence/12-shot.png'), 200), method: 'GET' })).arrayBuffer())).toEqual(PNG)
  })

  it('reads a file of a commit once for its copy', async () => {
    const { calls, resize } = counting()
    const committed = vi.fn(async () => ({ bytes: new Uint8Array(PNG) }))
    const store = { dir: tickets, names: EVIDENCE_FILE_PATTERN, limit: EVIDENCE_FILE_LIMIT_BYTES, nested: true as const, media: true as const, committed }
    const tiles = createImageHandler(() => store, { resize })
    const url = pictureAtWidth(`${address('demo/evidence/12-shot.png')}?commit=${'a'.repeat(40)}`, TILE_PICTURE_WIDTH)
    const answers = [await tiles({ url, method: 'GET' }), await tiles({ url, method: 'GET' })]
    for (const answer of answers) expect(Buffer.from(await answer.arrayBuffer()).toString()).toBe(`small:${TILE_PICTURE_WIDTH}:${PNG.length}`)
    expect(committed).toHaveBeenCalledTimes(1)
    expect(calls).toHaveLength(1)
  })

  it('leaves a clip, a HEAD and a range as they were', async () => {
    const { calls, resize } = counting()
    const tiles = createImageHandler((store) => evidenceImageStore(store, projects()), { resize })
    const clip = await tiles({ url: at(address('demo/evidence/12-clip.webm'), TILE_PICTURE_WIDTH), method: 'GET', headers: new Headers({ Range: 'bytes=0-9' }) })
    expect([clip.status, Buffer.from(await clip.arrayBuffer())]).toEqual([206, CLIP.subarray(0, 10)])
    expect((await tiles({ url: at(address('demo/evidence/12-shot.png'), TILE_PICTURE_WIDTH), method: 'HEAD' })).status).toBe(200)
    expect(calls).toEqual([])
  })

  it('refuses a width that is not one whole number of pixels up to the largest', async () => {
    const { resize } = counting()
    const tiles = createImageHandler((store) => evidenceImageStore(store, projects()), { resize })
    const url = address('demo/evidence/12-shot.png')
    for (const query of ['width=0', 'width=-1', 'width=1.5', 'width=abc', 'width=', `width=${MAX_PICTURE_WIDTH + 1}`, 'width=100&width=200']) {
      expect((await tiles({ url: `${url}?${query}`, method: 'GET' })).status, query).toBe(404)
    }
    expect((await tiles({ url: at(url, MAX_PICTURE_WIDTH), method: 'GET' })).status).toBe(200)
  })

  it('builds the address of a tile’s picture after a commit or alone', () => {
    expect(pictureAtWidth('worfy-image://evidence-0a1b2c3d/demo%2Fevidence%2F12-shot.png', 480)).toBe('worfy-image://evidence-0a1b2c3d/demo%2Fevidence%2F12-shot.png?width=480')
    expect(pictureAtWidth(`worfy-image://evidence-0a1b2c3d/a.png?commit=${'b'.repeat(40)}`, 480)).toBe(`worfy-image://evidence-0a1b2c3d/a.png?commit=${'b'.repeat(40)}&width=480`)
    // A file of the folder: its version, so another file at the name is another address (worfy-polish ticket 229).
    expect(pictureAtWidth('worfy-image://evidence-0a1b2c3d/a.png', 480, 1765000000123)).toBe(`worfy-image://evidence-0a1b2c3d/a.png?width=480&${IMAGE_VERSION_PARAM}=1765000000123`)
    expect(pictureAtWidth('worfy-image://evidence-0a1b2c3d/a.png', 480, null)).toBe('worfy-image://evidence-0a1b2c3d/a.png?width=480')
  })
})

describe('a tile shown again takes its picture from the window’s cache (worfy-polish ticket 229)', () => {
  const resize = (_bytes: Uint8Array, width: number) => ({ bytes: new Uint8Array(Buffer.from(`small:${width}`)), type: 'image/jpeg' })
  const tiles = () => createImageHandler((store) => evidenceImageStore(store, projects()), { resize })
  const cacheOf = async (handler: ReturnType<typeof createImageHandler>, url: string, method = 'GET') => {
    const response = await handler({ url, method })
    return [response.status, response.headers.get('Cache-Control')]
  }

  it('a copy of a file of the folder at its version may be kept; the same copy without a version, the file itself, a HEAD and a 404 never', async () => {
    const shot = address('demo/evidence/12-shot.png')
    const handler = tiles()
    expect(await cacheOf(handler, pictureAtWidth(shot, TILE_PICTURE_WIDTH, 1765000000123))).toEqual([200, PICTURE_COPY_CACHE])
    expect(await cacheOf(handler, pictureAtWidth(shot, TILE_PICTURE_WIDTH))).toEqual([200, 'no-store'])
    expect(await cacheOf(handler, shot)).toEqual([200, 'no-store'])
    expect(await cacheOf(handler, pictureAtWidth(shot, TILE_PICTURE_WIDTH, 1), 'HEAD')).toEqual([200, 'no-store'])
    expect(await cacheOf(handler, pictureAtWidth(address('demo/evidence/12-gone.png'), TILE_PICTURE_WIDTH, 1))).toEqual([404, 'no-store'])
    // The cache is private to this window and expires: nothing in it outlives an hour.
    expect(PICTURE_COPY_CACHE).toBe('private, max-age=3600')
  })

  it('a copy of a file of a commit may be kept: the commit pins its bytes; a commit the store reads from the folder does not', async () => {
    const committed = vi.fn(async () => ({ bytes: new Uint8Array(PNG) }))
    const store = { dir: tickets, names: EVIDENCE_FILE_PATTERN, limit: EVIDENCE_FILE_LIMIT_BYTES, nested: true as const, media: true as const, committed }
    const url = pictureAtWidth(`${address('demo/evidence/12-shot.png')}?commit=${'a'.repeat(40)}`, TILE_PICTURE_WIDTH)
    const handler = createImageHandler(() => store, { resize })
    expect(await cacheOf(handler, url)).toEqual([200, PICTURE_COPY_CACHE])
    // The second request is answered from main's kept copy, with the same header.
    expect(await cacheOf(handler, url)).toEqual([200, PICTURE_COPY_CACHE])
    expect(committed).toHaveBeenCalledTimes(1)
    // The store reads its folder whatever the commit: the bytes are the disk's, and only a version pins them.
    expect(await cacheOf(tiles(), url)).toEqual([200, 'no-store'])
  })

  it('a .jpeg served as its own copy keeps image/jpeg and the header of its address, made and kept alike (worfy-polish 228)', async () => {
    const resized = vi.fn(() => null)
    const handler = createImageHandler((store) => evidenceImageStore(store, projects()), { resize: resized })
    writeFileSync(join(tickets, 'demo', 'evidence', 'shot.jpeg'), PNG)
    const answer = async (url: string) => {
      const response = await handler({ url, method: 'GET' })
      return [response.status, response.headers.get('Content-Type'), response.headers.get('Cache-Control'), Buffer.from(await response.arrayBuffer()).equals(PNG)]
    }
    const shot = address('demo/evidence/shot.jpeg')
    // The first answer makes the copy (none: the resizer finds the picture no wider), the second is main's kept one.
    for (let round = 0; round < 2; round++) {
      expect(await answer(pictureAtWidth(shot, TILE_PICTURE_WIDTH, 1765000000123))).toEqual([200, 'image/jpeg', PICTURE_COPY_CACHE, true])
      expect(await answer(pictureAtWidth(shot, TILE_PICTURE_WIDTH))).toEqual([200, 'image/jpeg', 'no-store', true])
    }
    expect(resized).toHaveBeenCalledTimes(1)
  })

  it('refuses a version that is not one whole number', async () => {
    const shot = pictureAtWidth(address('demo/evidence/12-shot.png'), TILE_PICTURE_WIDTH)
    for (const query of [`${IMAGE_VERSION_PARAM}=`, `${IMAGE_VERSION_PARAM}=abc`, `${IMAGE_VERSION_PARAM}=1.5`, `${IMAGE_VERSION_PARAM}=-1`, `${IMAGE_VERSION_PARAM}=1&${IMAGE_VERSION_PARAM}=2`]) {
      expect((await tiles()({ url: `${shot}&${query}`, method: 'GET' })).status, query).toBe(404)
    }
  })
})
