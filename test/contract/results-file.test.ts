// The files of a Project's Results for a Linked machine's window (worfy-results ticket 13; ADR-0120, Amendment of
// 2026-12-06). On the Machine of the Project (B): `results.file` (src/main/results/result-files.ts) registered as the
// app registers src/main/ipc/results.ts, over a real Card pictures store, a real git repository whose `origin/main`
// commit holds the Evidence files, and a real topic folder; the list of Results is a hub over a list made here, as the
// list gives it (results-list.test.ts holds the list itself). On the Machine of the window (A): the worfy-image://
// handler with its second source (src/main/images/remote.ts), which asks B over a stand-in of the link.
//
// - B serves only the file the Result names, whole, in pieces of at most 4 MB: a Card's picture, an Evidence file from
//   the commit of its line (not the one on the disk), a prototype's .html. It refuses a Project not of this Machine, an
//   id not in the list, a part the Result has not, a file over the limit; no path ever comes in.
// - A shows the file at worfy-image://results.<machine label>/…, a clip in ranges; a B whose worfy does not know the
//   channel is a 502, which the window shows as its placeholder.
// - Over a real link connection (link-bench.ts, 127.0.0.1 only): `results.file` answers at Read only; Pin is refused at
//   Read only and at Full access.
//
// Every Project, file and Machine here is invented. Never run here: a real Claude Code or Agent SDK, Bonjour.
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { addClient } from '../../src/main/broadcast'
import { pinnedCardHandlers } from '../../src/main/ipc/pinned-card'
import { createImageHandler, imageStatus } from '../../src/main/images/protocol'
import { createLinkedImageSource } from '../../src/main/images/remote'
import { cardPictureImageStore, evidenceImageStore } from '../../src/main/images/stores'
import { fetchLinkedFile, FILE_CHUNK_BYTES, type LinkedFileDeps } from '../../src/main/link/file-chunks'
import { readOnlyRefusal } from '../../src/main/link/ipc-adapter'
import { prototypeTopicFolder } from '../../src/main/product/topic'
import { ResultsHub } from '../../src/main/results/hub'
import { readResultFileChunk, type ResultFileRequest, type ResultFilesDeps } from '../../src/main/results/result-files'
import { fullLayout } from '../../src/main/workflow/folder'
import { machineLabel } from '../../src/shared/cards/bridge'
import { cardPicturesStore, evidenceImagesStore, IMAGE_SCHEME, resultFileUrl } from '../../src/shared/images'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import type { AccessLevel } from '../../src/shared/ipc/link'
import { PIN_ON_OWN_MACHINE } from '../../src/shared/ipc/pinned-card'
import type { Result } from '../../src/shared/results/result'
import { APP_URL, INDEX_HTML } from '../app-url'
import { removeTestTree } from '../remove'
import { LinkBench, type BenchMachine } from './link-bench'

const env = await vi.hoisted(async () => {
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'worfy-results-file-')))
  process.env.WORFY_DATA_DIR = path.join(scratch, 'worfy-data')
  return { scratch }
})

vi.mock('electron', () => ({
  app: { on: () => undefined, getVersion: () => '0.2.0', isPackaged: false, getAppPath: () => '/', getPath: () => '/' },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null, getFocusedWindow: () => null },
  protocol: { registerSchemesAsPrivileged: () => undefined, handle: () => undefined },
  nativeTheme: { shouldUseDarkColors: false, on: () => undefined },
  session: { fromPartition: () => ({}) },
  nativeImage: {},
  dialog: {},
  shell: {},
}))
vi.mock('../../src/main/harness/script-env', () => ({ harnessScriptEnv: () => Promise.resolve(process.env) }))

const PROJECT = 'shop-0000000a'
const STAMP = '0123456789abcdef'
const MACHINE_B = '7a2d3b4c-5e6f-4a71-8b8c-0d1e2f3a4b5c'
const B_LABEL = machineLabel(MACHINE_B)!
const MB = 1024 * 1024

/** Bytes of `size` that tell one file from another: every byte is `seed` and its offset. */
const bytesOf = (size: number, seed: number): Buffer => {
  const out = Buffer.alloc(size)
  for (let at = 0; at < size; at += 1) out[at] = (seed + at) % 251
  return out
}

const root = join(env.scratch, 'repo')
const dataDir = join(env.scratch, 'data', PROJECT)
const picturesDir = join(dataDir, 'card-pictures')
const topicDir = join(root, 'docs', 'product', 'parity')
const evidence = (name: string): string => join(root, '.scratch', 'e', 'evidence', name)

const CARD_PICTURE = bytesOf(5 * MB, 1)
const BIG_PICTURE = bytesOf(9 * MB, 2)
const COMMITTED_LIGHT = bytesOf(3000, 3)
const DISK_LIGHT = bytesOf(3000, 4)
const COMMITTED_DARK = bytesOf(2000, 5)
const CLIP = bytesOf(70_000, 6)
const BOARD = Buffer.from('<!doctype html><html><head><title>Board</title></head><body>board</body></html>')

const git = (args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' })

function write(path: string, bytes: Buffer): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, bytes)
}

let commit: string

beforeAll(() => {
  mkdirSync(root, { recursive: true })
  git(['init', '-q', '-b', 'main'])
  write(evidence('03-panel-light.png'), COMMITTED_LIGHT)
  write(evidence('03-panel-dark.png'), COMMITTED_DARK)
  write(evidence('03-run.webm'), CLIP)
  write(join(topicDir, 'board.html'), BOARD)
  git(['add', '-A'])
  git(['commit', '-q', '-m', 'first'])
  commit = git(['rev-parse', 'HEAD']).trim()
  git(['update-ref', 'refs/remotes/origin/main', commit])
  // The folder lags behind main no more: its file differs from the one of the commit the line was read from.
  write(evidence('03-panel-light.png'), DISK_LIGHT)
  write(join(topicDir, 'big.html'), Buffer.concat([Buffer.from('<!doctype html>'), Buffer.alloc(8 * MB)]))
  write(join(picturesDir, `c1.${STAMP}.light.png`), CARD_PICTURE)
  write(join(picturesDir, `c2.${STAMP}.light.png`), BIG_PICTURE)
})

afterAll(() => removeTestTree(env.scratch))

const NO_ORIGIN = { session: null, epic: null, ticket: null, pr: null, topic: null }
const AT = '2026-11-01T00:00:00.000Z'
const picture = (light: string | null) => ({ status: 'picture', stamp: STAMP, light, dark: null, gaveUp: false }) as const

/** The list of B's Project, as the list gives it. */
const RESULTS = (): Result[] => [
  { id: 'card:c1', kind: 'card', title: 'Plan', at: AT, origin: NO_ORIGIN, image: picture(`c1.${STAMP}.light.png`), open: { kind: 'card', cardId: 'c1' } },
  { id: 'card:c2', kind: 'card', title: 'Large', at: AT, origin: NO_ORIGIN, image: picture(`c2.${STAMP}.light.png`), open: { kind: 'card', cardId: 'c2' } },
  { id: 'prototype:parity/board.html', kind: 'prototype', title: 'Board', at: AT, origin: { ...NO_ORIGIN, topic: 'parity' }, image: picture(null), open: { kind: 'file', path: 'docs/product/parity/board.html' } },
  { id: 'prototype:parity/big.html', kind: 'prototype', title: 'Big', at: AT, origin: { ...NO_ORIGIN, topic: 'parity' }, image: picture(null), open: { kind: 'file', path: 'docs/product/parity/big.html' } },
  {
    id: 'screenshot:e/evidence/03-panel-light.png',
    kind: 'screenshot',
    title: 'The panel',
    at: AT,
    origin: { ...NO_ORIGIN, epic: 'e', ticket: 3 },
    image: { status: 'evidence', path: 'e/evidence/03-panel-light.png', darkPath: 'e/evidence/03-panel-dark.png', commit },
    open: { kind: 'evidence', path: 'e/evidence/03-panel-light.png' },
  },
  {
    id: 'clip:e/evidence/03-run.webm',
    kind: 'clip',
    title: 'The run',
    at: AT,
    origin: { ...NO_ORIGIN, epic: 'e', ticket: 3 },
    image: { status: 'evidence', path: 'e/evidence/03-run.webm', darkPath: null, commit },
    open: { kind: 'evidence', path: 'e/evidence/03-run.webm' },
  },
  { id: 'story:e/story.md', kind: 'story', title: 'Story', at: AT, origin: NO_ORIGIN, image: { status: 'none', reason: 'story' }, open: { kind: 'story', path: 'e/story.md' } },
]

let hub: ResultsHub
/** What B's main reads for `results.file`, as src/main/ipc/results.ts gives it (appResultFile). */
let deps: ResultFilesDeps
let handlers: Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>

beforeEach(async () => {
  hub = new ResultsHub({ read: (projectId) => (projectId === PROJECT ? Promise.resolve(RESULTS()) : Promise.reject(new Error(`no Project ${projectId}`))), follow: () => () => undefined })
  deps = {
    hasProject: (projectId) => projectId === PROJECT,
    result: (projectId, resultId) => hub.find(projectId, resultId),
    cardPictures: async (projectId) => cardPictureImageStore(cardPicturesStore(projectId)!, { ids: () => [PROJECT], dataDirOf: () => dataDir }),
    evidence: (projectId) =>
      evidenceImageStore(evidenceImagesStore(projectId)!, { ids: () => [PROJECT], rootOf: () => root, layoutOf: (at) => Promise.resolve({ ...fullLayout(at), finish: 'pr-green-ci' }) }),
    prototypeTopic: (_projectId, topic) => Promise.resolve(prototypeTopicFolder(fullLayout(root), topic)),
  }
  const { registerIpc, appUrlMatcher } = await import('../../src/main/ipc/index')
  const { resultsHandlers } = await import('../../src/main/ipc/results')
  handlers = new Map()
  await registerIpc(
    { handle: (channel, listener) => handlers.set(channel, listener as never) },
    {
      modules: { './results.ts': () => Promise.resolve(resultsHandlers(() => hub, undefined, undefined, undefined, (request) => readResultFileChunk(deps, request))) },
      isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }),
    },
  )
})

afterEach(() => hub.close())

/** A calls `results.file` on B, as a client of a link connection. */
async function callB(input: unknown): Promise<IpcResult<unknown>> {
  const listener = handlers.get(`${IPC_CHANNEL_PREFIX}results.file`)!
  return (await listener({ senderFrame: { url: APP_URL }, sender: { id: 'link:machine-a/1' } } as unknown as IpcMainInvokeEvent, input)) as IpcResult<unknown>
}

/** Every call A made to B, with its channel and input. */
let calls: { channel: string; input: Record<string, unknown> }[]
/** How B answers: as its main does, or as a worfy that does not know the channel. */
let bKnows: boolean
const link: LinkedFileDeps = {
  machines: () => Promise.resolve([{ id: MACHINE_B }]),
  call: (_machine, channel, input) => {
    calls.push({ channel, input: input as Record<string, unknown> })
    return bKnows ? callB(input) : Promise.resolve({ ok: false, error: `${channel} is not a channel of this Machine` })
  },
}

beforeEach(() => {
  calls = []
  bKnows = true
})

/** A's whole file of `part` of Result `resultId`, glued from B's pieces. */
const whole = (resultId: string, part: ResultFileRequest['part'], projectId = PROJECT) =>
  fetchLinkedFile(link, { machineLabel: B_LABEL, channel: 'results.file', input: (offset, length) => ({ projectId, resultId, part, offset, length }), head: false, limit: 8 * MB })

/** A file A got, its bytes as hex (a short diff when they differ); throws for no file. */
function fileOf(file: Awaited<ReturnType<typeof whole>>): { extension: string; bytes: string } {
  if (file.status !== 'file') throw new Error(`no file: ${JSON.stringify(file)}`)
  return { extension: file.extension, bytes: Buffer.from(file.bytes).toString('hex') }
}

describe('results.file on the Machine of the Project', () => {
  it('a Card’s picture comes whole, in pieces of at most 4 MB', async () => {
    const file = await whole('card:c1', 'light')
    expect(fileOf(file)).toEqual({ extension: '.png', bytes: CARD_PICTURE.toString('hex') })
    expect(calls.map((each) => [each.input.offset, each.input.length])).toEqual([
      [0, FILE_CHUNK_BYTES],
      [FILE_CHUNK_BYTES, FILE_CHUNK_BYTES],
    ])
  })

  it('an Evidence file comes from the commit its line was read from, not from the folder; the dark shot of its screen too', async () => {
    expect(fileOf(await whole('screenshot:e/evidence/03-panel-light.png', 'light'))).toEqual({ extension: '.png', bytes: COMMITTED_LIGHT.toString('hex') })
    expect(fileOf(await whole('screenshot:e/evidence/03-panel-light.png', 'dark'))).toEqual({ extension: '.png', bytes: COMMITTED_DARK.toString('hex') })
    expect(fileOf(await whole('clip:e/evidence/03-run.webm', 'light'))).toEqual({ extension: '.webm', bytes: CLIP.toString('hex') })
  })

  it('a prototype’s .html comes whole', async () => {
    expect(fileOf(await whole('prototype:parity/board.html', 'prototype'))).toEqual({ extension: '.html', bytes: BOARD.toString('hex') })
  })

  it('refuses a Project that is not of this Machine', async () => {
    const answer = await callB({ projectId: 'other-0000000b', resultId: 'card:c1', part: 'light' })
    expect(answer.ok).toBe(false)
    expect(answer.ok ? null : answer.error).toContain('other-0000000b is not a Project of this Machine')
  })

  it('an id the list does not have — a path in its place too — is missing; so is a part the Result has not', async () => {
    for (const [resultId, part] of [
      ['card:c3', 'light'],
      ['e/evidence/03-panel-light.png', 'light'],
      ['../../card-pictures/c1.0123456789abcdef.light.png', 'light'],
      [join(picturesDir, `c1.${STAMP}.light.png`), 'light'],
      ['prototype:parity/../../../.scratch/e/evidence/03-panel-light.png', 'prototype'],
      // A Card has no dark picture yet and no page; a prototype no picture yet; a clip no dark shot; a story no file.
      ['card:c1', 'dark'],
      ['card:c1', 'prototype'],
      ['prototype:parity/board.html', 'light'],
      ['screenshot:e/evidence/03-panel-light.png', 'prototype'],
      ['clip:e/evidence/03-run.webm', 'dark'],
      ['story:e/story.md', 'light'],
    ] as const) {
      expect(await callB({ projectId: PROJECT, resultId, part }), `${resultId} ${part}`).toEqual({ ok: true, value: { status: 'missing' } })
    }
  })

  it('a file over the limit is refused unread: a Card’s picture over 8 MB is too large, a prototype over 8 MB no prototype', async () => {
    expect(await callB({ projectId: PROJECT, resultId: 'card:c2', part: 'light' })).toEqual({ ok: true, value: { status: 'too-large', size: BIG_PICTURE.byteLength } })
    expect(await callB({ projectId: PROJECT, resultId: 'prototype:parity/big.html', part: 'prototype' })).toEqual({ ok: true, value: { status: 'missing' } })
  })

  it('an Evidence file of a commit over the limit is too large', async () => {
    const result = await readResultFileChunk(
      {
        ...deps,
        evidence: async () => ({ dir: root, names: /^e\/evidence\/.+$/u, limit: 8 * MB, nested: true, media: true, committed: () => Promise.resolve('too-large') }),
      },
      { projectId: PROJECT, resultId: 'screenshot:e/evidence/03-panel-light.png', part: 'light', offset: 0, length: FILE_CHUNK_BYTES },
    )
    expect(result).toEqual({ status: 'too-large', size: 8 * MB + 1 })
  })

  it('the input holds no path: a call with one is refused by the channel’s schema', async () => {
    expect((await callB({ projectId: PROJECT, resultId: 'card:c1', part: '../c1.png' })).ok).toBe(false)
    expect((await callB({ projectId: PROJECT, resultId: 'card:c1', part: 'light', length: FILE_CHUNK_BYTES + 1 })).ok).toBe(false)
  })
})

describe('worfy-image://results.<machine label> on the Machine of the window', () => {
  const handle = createImageHandler(() => null, {}, createLinkedImageSource(link))
  const get = (url: string, range?: string) => handle({ url, method: 'GET', ...(range === undefined ? {} : { headers: new Headers({ Range: range }) }) })

  it('a Card’s picture: the bytes of B, asked by the Project, the Result and the theme — no path, no store, no file name', async () => {
    const response = await get(resultFileUrl(PROJECT, 'card:c1', 'light', B_LABEL, `c1.${STAMP}.light.png`))
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/png')
    expect(Buffer.from(await response.arrayBuffer()).equals(CARD_PICTURE)).toBe(true)
    expect(new Set(calls.map((each) => each.channel))).toEqual(new Set(['results.file']))
    for (const { input } of calls) expect(Object.keys(input).sort()).toEqual(['length', 'offset', 'part', 'projectId', 'resultId'])
    expect(calls[0]!.input).toMatchObject({ projectId: PROJECT, resultId: 'card:c1', part: 'light' })
  })

  it('an Evidence screenshot of the commit, its dark shot, and a clip in ranges', async () => {
    const light = await get(resultFileUrl(PROJECT, 'screenshot:e/evidence/03-panel-light.png', 'light', B_LABEL, commit))
    expect(Buffer.from(await light.arrayBuffer()).equals(COMMITTED_LIGHT)).toBe(true)
    const dark = await get(resultFileUrl(PROJECT, 'screenshot:e/evidence/03-panel-light.png', 'dark', B_LABEL, commit))
    expect(Buffer.from(await dark.arrayBuffer()).equals(COMMITTED_DARK)).toBe(true)
    const clip = await get(resultFileUrl(PROJECT, 'clip:e/evidence/03-run.webm', 'light', B_LABEL, commit), 'bytes=100-199')
    expect(clip.status).toBe(206)
    expect(clip.headers.get('content-type')).toBe('video/webm')
    expect(clip.headers.get('content-range')).toBe(`bytes 100-199/${CLIP.byteLength}`)
    expect(Buffer.from(await clip.arrayBuffer()).equals(CLIP.subarray(100, 200))).toBe(true)
  })

  it('B’s refusals: missing is a 404, too large a 413; a prototype’s page and an address without a Machine are never served here', async () => {
    expect((await get(resultFileUrl(PROJECT, 'card:c3', 'light', B_LABEL, 'x'))).status).toBe(404)
    expect((await get(resultFileUrl(PROJECT, 'card:c2', 'light', B_LABEL, 'x'))).status).toBe(413)
    expect(await imageStatus(handle, resultFileUrl(PROJECT, 'card:c2', 'light', B_LABEL, 'x'))).toBe('too-large')
    calls = []
    const page = resultFileUrl(PROJECT, 'prototype:parity/board.html', 'light', B_LABEL, 'x').replace('part=light', 'part=prototype')
    expect((await get(page)).status).toBe(404)
    expect((await get(`${IMAGE_SCHEME}://results/${encodeURIComponent('card:c1')}?project=${PROJECT}&part=light`)).status).toBe(404)
    expect((await get(resultFileUrl(PROJECT, 'card:c1', 'light', B_LABEL, 'x').replace(`project=${PROJECT}&`, ''))).status).toBe(404)
    expect(calls).toEqual([])
  })

  it('a B whose worfy does not know results.file: a 502, unreachable — no error thrown; the window shows its placeholder', async () => {
    bKnows = false
    const url = resultFileUrl(PROJECT, 'card:c1', 'light', B_LABEL, 'x')
    expect((await get(url)).status).toBe(502)
    expect(await imageStatus(handle, url)).toBe('unreachable')
  })
})

describe('over a link connection: the access of A to B', () => {
  let bench: LinkBench
  let a: BenchMachine
  let b: BenchMachine

  beforeEach(async () => {
    bench = new LinkBench({
      addClient,
      ipcModules: {
        './link.ts': () => import('../../src/main/ipc/link').then((module) => module.default),
        './results.ts': async () => (await import('../../src/main/ipc/results')).resultsHandlers(() => hub, undefined, undefined, undefined, (request) => readResultFileChunk(deps, request)),
        './pinned-card.ts': () => Promise.resolve(pinnedCardHandlers(() => dataDir, () => new Set())),
      },
    })
    a = await bench.machine('alpha')
    b = await bench.machine('beta')
    await bench.link(a, b)
    await a.service.connect(b.service.machine.id)
  })

  afterEach(async () => {
    await bench.close()
  })

  const setAccess = (level: AccessLevel): void => {
    b.service.settings.set({ projectsAccess: true, machines: { [a.service.machine.id]: level } })
  }
  const call = (channel: string, input: unknown): Promise<IpcResult<unknown>> => a.service.call(b.service.machine.id, channel, input)

  it('Read only: results.file answers — viewing is reading; Pin is refused', async () => {
    setAccess('read')
    const answer = await call('results.file', { projectId: PROJECT, resultId: 'prototype:parity/board.html', part: 'prototype' })
    expect(answer).toMatchObject({ ok: true, value: { status: 'file', extension: '.html', size: BOARD.byteLength } })
    expect(await call('pinnedCard.set', { projectId: PROJECT, cardId: 'c1' })).toEqual({ ok: false, error: readOnlyRefusal('beta') })
  })

  it('Full access: results.file answers; Pin is still refused, with its reason', async () => {
    setAccess('all')
    expect(await call('results.file', { projectId: PROJECT, resultId: 'card:c1', part: 'light', length: 10 })).toMatchObject({ ok: true, value: { status: 'file', size: CARD_PICTURE.byteLength } })
    const pin = await call('pinnedCard.set', { projectId: PROJECT, cardId: 'c1' })
    expect(pin.ok).toBe(false)
    expect(pin.ok ? null : pin.error).toContain(PIN_ON_OWN_MACHINE)
  })
})
