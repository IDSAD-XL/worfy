// The Evidence file from the commit its line was read from (worfy-results ticket 04; ADR-0120, point 5; ADR-0107): the
// handler of src/main/images/protocol.ts with the Evidence store of src/main/images/stores.ts over a real git repository
// whose folder lags behind `origin/main`. The Evidence line is read from the main branch commit (refTree, as the
// workflow reader reads it), the window's address (evidenceFileAt) carries that commit, and the bytes come from git
// objects of it, through git processes — not from the folder, where the file is not yet. A clip of that commit is served
// in ranges, so a <video> can seek. In Silent mode and for a Tickets root outside git the file comes from the disk, as
// before, whatever commit the address names. Nothing is written into the Project's repository.
import { execFileSync } from 'node:child_process'
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { evidenceImagesStore, IMAGE_SCHEME } from '../../src/shared/images'
import { DEFAULT_DOC_HEADINGS } from '../../src/shared/workflow/doc-headings'
import { evidenceCommitOf, evidenceFileAt, evidenceFileOf, evidenceItems } from '../../src/shared/workflow/evidence'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({
  protocol: { registerSchemesAsPrivileged: () => undefined, handle: () => undefined },
  app: { on: () => undefined, getPath: () => tmpdir() },
  BrowserWindow: { getAllWindows: () => [] },
  dialog: {},
  shell: {},
  session: {},
}))

const { createImageHandler, differsOnDisk, imageStatus, parseImageUrl } = await import('../../src/main/images/protocol')
const { evidenceGit, evidenceGitEnv, evidenceImageStore, readBlob } = await import('../../src/main/images/stores')
const { fullLayout } = await import('../../src/main/workflow/folder')
const { refTree, resolveSource, sourceView } = await import('../../src/main/workflow/main-ref')
type ProjectLayout = ReturnType<typeof fullLayout>

const DEMO = 'demo-0a1b2c3d'
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 7)])
/** Another picture, for the file the folder has: what is served shows where it came from. */
const DISK_PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 9)])
/** 300 bytes, each its own offset modulo 256: a range is checked by its bytes. */
const CLIP = Buffer.from(Array.from({ length: 300 }, (_, at) => at % 256))

const TICKET = [
  '# 04: Shot',
  '',
  'Status: done',
  '',
  DEFAULT_DOC_HEADINGS.doneSection,
  '',
  '- [x] (manual) The panel',
  '  - evidence: screenshot pass · `../evidence/04-shot.png` · mac dev · abcdef1 · scrub: 2026-12-05',
  '- [x] (manual) The clip',
  '  - evidence: video pass · `../evidence/04-clip.webm` · mac dev · abcdef1 · scrub: 2026-12-05',
  '',
].join('\n')

let scratch: string
let root: string
let layout: ProjectLayout
/** The commit of `origin/main`, which added the Evidence files; the folder stands one commit before it. */
let main: string
/** The git commands the store ran, and the blobs it read. */
let gitCalls: string[][]
let blobCalls: string[]
let handle: ReturnType<typeof createImageHandler>

function git(args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' })
}

function write(path: string, bytes: string | Buffer): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, bytes)
}

const projects = (layoutOf: (root: string) => ProjectLayout = () => layout) => ({
  ids: () => [DEMO],
  rootOf: () => root,
  layoutOf: async (path: string) => layoutOf(path),
  places: { home: join(scratch, 'home') },
  git: (cwd: string, args: string[]) => {
    gitCalls.push(args)
    return evidenceGit(cwd, args)
  },
  blob: (cwd: string, oid: string, limit: number) => {
    blobCalls.push(oid)
    return readBlob(cwd, oid, limit)
  },
})

const get = (url: string, range?: string) => handle({ url, method: 'GET', headers: new Headers(range === undefined ? {} : { Range: range }) })
const bytesOf = async (response: Response) => Buffer.from(await response.arrayBuffer())

/** Every file and folder under `dir`, `.git` included, with its size and time: what a write would change. */
function snapshot(dir: string): Map<string, string> {
  const seen = new Map<string, string>()
  const walk = (at: string) => {
    for (const name of readdirSync(at)) {
      const path = join(at, name)
      const info = lstatSync(path)
      seen.set(relative(dir, path), `${info.size}:${info.mtimeMs}`)
      if (info.isDirectory()) walk(path)
    }
  }
  walk(dir)
  return seen
}

/** The Evidence lines of the Ticket as the main branch has it, and the address the window builds for each file. */
async function addressesFromMain(): Promise<{ commit: string | null; shot: string; clip: string }> {
  const source = await resolveSource(root, layout, { details: false })
  if (source.kind !== 'ref') throw new Error('the main branch did not resolve')
  const texts = await refTree(source, source.ticketsRel).texts(['demo/issues/04-shot.md'])
  const lines = evidenceItems(texts.get('demo/issues/04-shot.md') ?? '').flatMap((item) => item.evidence)
  const [shot, clip] = lines.map((line) => evidenceFileOf('demo', line.ref))
  const commit = evidenceCommitOf(sourceView(source))
  return { commit, shot: evidenceFileAt(DEMO, shot!, commit)!, clip: evidenceFileAt(DEMO, clip!, commit)! }
}

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-evidence-from-commit-')))
  root = join(scratch, 'demo')
  mkdirSync(root)
  mkdirSync(join(scratch, 'home'))
  layout = fullLayout(root)
  gitCalls = []
  blobCalls = []
  git(['init', '-q', '-b', 'work'])
  write(join(root, 'README.md'), 'demo\n')
  write(join(root, '.scratch', 'demo', 'spec.md'), '# Demo\n')
  write(join(root, '.scratch', 'demo', 'issues', '04-shot.md'), TICKET.replace(/ {2}- evidence:.*\n/gu, ''))
  git(['add', '-A'])
  git(['commit', '-q', '-m', 'the Ticket'])
  // The work lands on main from another branch; the folder stays on the commit before it.
  git(['checkout', '-q', '-b', 'landed'])
  write(join(root, '.scratch', 'demo', 'issues', '04-shot.md'), TICKET)
  write(join(root, '.scratch', 'demo', 'evidence', '04-shot.png'), PNG)
  write(join(root, '.scratch', 'demo', 'evidence', '04-clip.webm'), CLIP)
  git(['add', '-A'])
  git(['commit', '-q', '-m', 'the Evidence'])
  main = git(['rev-parse', 'HEAD']).trim()
  git(['update-ref', 'refs/remotes/origin/main', main])
  git(['checkout', '-q', 'work'])
  handle = createImageHandler((store) => (store === evidenceImagesStore(DEMO) ? evidenceImageStore(store, projects()) : null))
})

afterEach(() => {
  removeTestTree(scratch)
})

describe('an Evidence file of a folder that lags behind main', () => {
  it('opens from the commit its line was read from, with the bytes of that commit', async () => {
    const { commit, shot } = await addressesFromMain()
    expect(commit).toBe(main)
    expect(shot).toBe(`${IMAGE_SCHEME}://evidence-0a1b2c3d/demo%2Fevidence%2F04-shot.png?commit=${main}`)
    // The folder does not have the file: read from the disk, the window would say «File not found».
    expect((await get(evidenceFileAt(DEMO, 'demo/evidence/04-shot.png', null)!)).status).toBe(404)
    const response = await get(shot)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/png')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(await bytesOf(response)).toEqual(PNG)
    expect(await imageStatus(handle, shot)).toBe('ok')
  })

  it('tells whether the folder has another file at the path than the commit shown (worfy-polish ticket 415)', async () => {
    const { shot, clip } = await addressesFromMain()
    const onDisk = join(root, '.scratch', 'demo', 'evidence', '04-shot.png')
    // Not in the folder at all: opening it says so by itself.
    expect(await differsOnDisk(handle, shot)).toBe(false)
    // The same number of bytes, other ones.
    write(onDisk, DISK_PNG)
    expect(DISK_PNG).toHaveLength(PNG.length)
    expect(await differsOnDisk(handle, shot)).toBe(true)
    write(onDisk, PNG)
    expect(await differsOnDisk(handle, shot)).toBe(false)
    // Over the 8 MB served: not the file of the commit, which is.
    write(join(root, '.scratch', 'demo', 'evidence', '04-clip.webm'), Buffer.alloc(8 * 1024 * 1024 + 1))
    expect(await differsOnDisk(handle, clip)).toBe(true)
    // Nothing of a commit was shown: an address without one, a commit without the file.
    expect(await differsOnDisk(handle, evidenceFileAt(DEMO, 'demo/evidence/04-shot.png', null)!)).toBe(false)
    expect(await differsOnDisk(handle, evidenceFileAt(DEMO, 'demo/evidence/04-shot.png', 'f'.repeat(40))!)).toBe(false)
  })

  it('reads git objects through git processes and writes nothing into the repository', async () => {
    const { shot, clip } = await addressesFromMain()
    const before = snapshot(root)
    expect((await get(shot)).status).toBe(200)
    expect((await get(clip, 'bytes=0-9')).status).toBe(206)
    expect(snapshot(root)).toEqual(before)
    const blob = git(['rev-parse', `${main}:.scratch/demo/evidence/04-shot.png`]).trim()
    expect(blobCalls).toContain(blob)
    expect(gitCalls.some((args) => args.includes('ls-tree'))).toBe(true)
  })

  it('a file read again is found in its commit once: the second read runs one git process, not two (worfy-polish ticket 225)', async () => {
    const { shot } = await addressesFromMain()
    const listings = () => gitCalls.filter((args) => args.includes('ls-tree')).length
    expect(await bytesOf(await get(shot))).toEqual(PNG)
    const first = listings()
    expect(first).toBe(1)
    expect(await bytesOf(await get(shot))).toEqual(PNG)
    expect(listings()).toBe(first)
    expect(blobCalls).toHaveLength(2)
  })

  it('serves a clip of that commit in ranges, so a <video> can seek', async () => {
    const { clip } = await addressesFromMain()
    const whole = await get(clip)
    expect(whole.status).toBe(200)
    expect(whole.headers.get('accept-ranges')).toBe('bytes')
    expect(whole.headers.get('content-type')).toBe('video/webm')
    expect(await bytesOf(whole)).toEqual(CLIP)
    const seek = await get(clip, 'bytes=100-199')
    expect(seek.status).toBe(206)
    expect(seek.headers.get('content-range')).toBe('bytes 100-199/300')
    expect(await bytesOf(seek)).toEqual(CLIP.subarray(100, 200))
    const tail = await get(clip, 'bytes=-50')
    expect(tail.status).toBe(206)
    expect(await bytesOf(tail)).toEqual(CLIP.subarray(250))
    expect((await get(clip, 'bytes=300-')).status).toBe(416)
    const head = await handle({ url: clip, method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(head.headers.get('content-length')).toBe('300')
  })

  it('serves only what the store serves from that commit too', async () => {
    write(join(root, 'secret.png'), PNG)
    write(join(root, '.scratch', 'demo', 'evidence', 'big.png'), Buffer.alloc(8 * 1024 * 1024 + 1))
    git(['checkout', '-q', 'landed'])
    // A link in the commit (put into the index directly: a Windows runner makes no symlink), a file over 8 MB, a file
    // outside `evidence/`.
    git(['add', '-A'])
    write(join(scratch, 'link-target'), '04-shot.png')
    const target = git(['hash-object', '-w', join(scratch, 'link-target')]).trim()
    git(['update-index', '--add', '--cacheinfo', `120000,${target},.scratch/demo/evidence/link.png`])
    git(['commit', '-q', '-m', 'more'])
    const more = git(['rev-parse', 'HEAD']).trim()
    git(['update-ref', 'refs/remotes/origin/main', more])
    git(['checkout', '-q', 'work'])
    const at = (relPath: string, commit: string = more) => `${IMAGE_SCHEME}://${evidenceImagesStore(DEMO)}/${encodeURIComponent(relPath)}?commit=${commit}`
    expect((await get(at('demo/evidence/04-shot.png'))).status).toBe(200)
    expect((await get(at('demo/evidence/link.png'))).status).toBe(404)
    expect((await get(at('demo/evidence/big.png'))).status).toBe(413)
    expect((await get(at('demo/evidence/none.png'))).status).toBe(404)
    expect((await get(at('demo/issues/04-shot.md'))).status).toBe(404)
    expect((await get(at('demo/evidence/../../../secret.png'))).status).toBe(404)
    // A commit the repository does not have, a spelling that is no commit, and a ref name are not read.
    expect((await get(at('demo/evidence/04-shot.png', 'f'.repeat(40)))).status).toBe(404)
    expect(parseImageUrl(`${IMAGE_SCHEME}://${evidenceImagesStore(DEMO)}/x.png?commit=HEAD`)).toBeNull()
    expect(parseImageUrl(`${IMAGE_SCHEME}://${evidenceImagesStore(DEMO)}/x.png?commit=--output%3Dx`)).toBeNull()
    expect(gitCalls.flat().some((arg) => arg.startsWith('--output'))).toBe(false)
  })
})

describe('a partial clone without the blob of the file', () => {
  it('fetches nothing from origin: the file is not found, and nothing is written into the clone', async () => {
    git(['config', 'uploadpack.allowFilter', 'true'])
    const clone = join(scratch, 'clone')
    // Only the blobs of `work` come with the clone; those of the Evidence, on `landed`, stay at origin.
    execFileSync('git', ['clone', '-q', '--filter=blob:none', '-b', 'work', pathToFileURL(root).href, clone])
    execFileSync('git', ['update-ref', 'refs/remotes/origin/main', main], { cwd: clone })
    const blob = git(['rev-parse', `${main}:.scratch/demo/evidence/04-shot.png`]).trim()
    const present = () => execFileSync('git', ['cat-file', '--batch-check=%(objectname)', '--batch-all-objects'], { cwd: clone, encoding: 'utf8' }).split('\n')
    expect(present()).not.toContain(blob)
    handle = createImageHandler((store) => evidenceImageStore(store, { ids: () => [DEMO], rootOf: () => clone, layoutOf: async () => fullLayout(clone), places: { home: join(scratch, 'home') } }))
    const before = snapshot(clone)
    // A lazy fetch would bring the blob from origin, write it into the clone and serve it.
    expect((await get(evidenceFileAt(DEMO, 'demo/evidence/04-shot.png', main)!)).status).toBe(404)
    expect(snapshot(clone)).toEqual(before)
    // Each of the two git processes on its own: neither the listing nor the blob's read fetches it.
    await expect(evidenceGit(clone, ['ls-tree', '-z', '-l', '--full-tree', main, '--', '.scratch/demo/evidence/04-shot.png'])).resolves.not.toMatch(/ \d+\t/u)
    await expect(readBlob(clone, blob, 1024 * 1024)).rejects.toThrow()
    expect(snapshot(clone)).toEqual(before)
    expect(present()).not.toContain(blob)
  })

  it('a file not found is asked for again: once the blob comes, the picture shows (worfy-polish ticket 225)', async () => {
    git(['config', 'uploadpack.allowFilter', 'true'])
    const clone = join(scratch, 'clone')
    execFileSync('git', ['clone', '-q', '--filter=blob:none', '-b', 'work', pathToFileURL(root).href, clone])
    execFileSync('git', ['update-ref', 'refs/remotes/origin/main', main], { cwd: clone })
    handle = createImageHandler((store) => evidenceImageStore(store, { ids: () => [DEMO], rootOf: () => clone, layoutOf: async () => fullLayout(clone), places: { home: join(scratch, 'home') } }))
    const shot = evidenceFileAt(DEMO, 'demo/evidence/04-shot.png', main)!
    expect((await get(shot)).status).toBe(404)
    // The blob comes with the person's own fetch: the same bytes are the same object.
    const shotFile = join(scratch, 'shot.png')
    writeFileSync(shotFile, PNG)
    execFileSync('git', ['hash-object', '-w', shotFile], { cwd: clone })
    expect(await bytesOf(await get(shot))).toEqual(PNG)
  })

  it('the git that reads a commit runs without a lazy fetch and without a variable that points it elsewhere', () => {
    const env = evidenceGitEnv({ PATH: '/bin', GIT_DIR: '/elsewhere/.git', GIT_NO_LAZY_FETCH: '0' })
    expect(env).toMatchObject({ PATH: '/bin', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' })
    expect(env.GIT_DIR).toBeUndefined()
  })
})

describe('where worfy reads the folder (ADR-0107), the file comes from the disk', () => {
  it('in Silent mode, whatever commit the address names', async () => {
    const workflow = join(scratch, 'workflow')
    write(join(workflow, 'demo', 'evidence', '04-shot.png'), DISK_PNG)
    const silent: ProjectLayout = { ...layout, mode: 'silent', workflowFolder: workflow, ticketsRoot: workflow }
    handle = createImageHandler((store) => evidenceImageStore(store, projects(() => silent)))
    for (const commit of [main, null]) {
      const response = await get(evidenceFileAt(DEMO, 'demo/evidence/04-shot.png', commit)!)
      expect(response.status).toBe(200)
      expect(await bytesOf(response)).toEqual(DISK_PNG)
    }
    expect(blobCalls).toEqual([])
  })

  it('for a Tickets root outside git', async () => {
    const plain = join(scratch, 'plain')
    write(join(plain, '.scratch', 'demo', 'evidence', '04-shot.png'), DISK_PNG)
    handle = createImageHandler((store) => evidenceImageStore(store, projects(() => fullLayout(plain))))
    const response = await get(evidenceFileAt(DEMO, 'demo/evidence/04-shot.png', main)!)
    expect(response.status).toBe(200)
    expect(await bytesOf(response)).toEqual(DISK_PNG)
    expect(blobCalls).toEqual([])
  })

  it('and a model read from the folder gives an address without a commit', () => {
    expect(evidenceCommitOf(null)).toBeNull()
    expect(evidenceCommitOf(undefined)).toBeNull()
    expect(evidenceCommitOf({ ref: null, sha: main, updatedAt: null, notice: 'neither origin/HEAD nor origin/main resolves' })).toBeNull()
    expect(evidenceFileAt(DEMO, 'demo/evidence/04-shot.png', null)).toBe(`${IMAGE_SCHEME}://evidence-0a1b2c3d/demo%2Fevidence%2F04-shot.png`)
  })
})
