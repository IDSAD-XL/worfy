// The sources a model on this computer reads (src/main/insights/diagnose/source.ts, worfy-insights ticket 06): out of a real clone with
// the real git, and out of an archive a server of the test gives in place of GitHub. No other address is asked.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ArchiveTooLarge, sourcesOf, unpackSources, type SourceOptions } from '../../src/main/insights/diagnose/source'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

let root: string
let server: Server
let archive: Buffer | 'never'
let asked: string[]

beforeEach(async () => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-sources-')))
  writeFileSync(join(root, 'gitconfig'), '[user]\n\tname = Ann Example\n\temail = ann@example.com\n[core]\n\tlongpaths = true\n[maintenance]\n\tauto = false\n[gc]\n\tauto = 0\n[init]\n\tdefaultBranch = main\n')
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(root, 'gitconfig'))
  asked = []
  archive = Buffer.alloc(0)
  server = createServer((_request, response) => {
    if (archive !== 'never') response.end(archive)
    else response.write('x')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
})
afterEach(async () => {
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
  vi.unstubAllEnvs()
  removeTestTree(root)
})

const clone = (): string => join(root, 'update', 'repo')
const folder = (): string => join(root, 'insights', 'source')
/** GitHub, at this computer. */
const github: typeof fetch = (input, init) => {
  asked.push(String(input))
  return fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, init)
}
const sources = (over: Partial<SourceOptions> = {}): Promise<string> => sourcesOf({ folder: folder(), clone: clone(), commit: '71e3506', signal: new AbortController().signal, fetch: github, ...over })
/** Every file under `at`, with its text. */
const filesOf = (at: string): Record<string, string> =>
  Object.fromEntries(
    readdirSync(at, { recursive: true, withFileTypes: true })
      .filter((entry) => !entry.isDirectory())
      .map((entry) => join(entry.parentPath, entry.name))
      .sort()
      .map((file) => [file.slice(at.length + 1).split(sep).join('/'), readFileSync(file, 'utf8')]),
  )

const git = (...args: string[]): string => execFileSync('git', ['-C', clone(), ...args], { encoding: 'utf8' }).trim()
const put = (path: string, text: string): void => {
  const file = join(clone(), ...path.split('/'))
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
}

interface Entry {
  name: string
  text?: string
  type?: string
  link?: string
  prefix?: string
}
/** A tar of these entries, as git writes one. */
function tar(...entries: Entry[]): Buffer {
  const blocks = entries.flatMap(({ name, text = '', type = '0', link = '', prefix = '' }) => {
    const header = Buffer.alloc(512)
    const body = Buffer.from(text)
    header.write(name, 0, 100)
    header.write('0000644\0', 100)
    header.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124)
    header.write(type, 156)
    header.write(link, 157, 100)
    header.write('ustar\x0000', 257)
    header.write(prefix, 345, 155)
    return [header, body, Buffer.alloc((512 - (body.length % 512)) % 512)]
  })
  return Buffer.concat([...blocks, Buffer.alloc(1024)])
}
/** One record of the attributes of the next entry; its length counts itself. */
const attribute = (key: string, value: string): string => {
  const rest = ` ${key}=${value}\n`
  let length = rest.length + 1
  while (String(length).length + rest.length !== length) length = String(length).length + rest.length
  return `${length}${rest}`
}
/** In pieces of odd sizes, as they come over a network. */
async function* pieces(bytes: Buffer, size: number): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < bytes.length; at += size) yield bytes.subarray(at, at + size)
}

describe('out of the clone of the Update', () => {
  const LONG = `src/${'folder-with-a-long-name/'.repeat(6)}${'a-file-with-a-long-name-'.repeat(5)}.ts`

  it('come at the commit of the build, and the clone stays as it is: its HEAD, its index and its files', async () => {
    mkdirSync(clone(), { recursive: true })
    git('init')
    // As git for Windows is set up; worfy passes no GIT_* variable on, so it stands in the clone.
    git('config', 'core.autocrlf', 'true')
    put('src/main/index.ts', 'old\n')
    put(LONG, 'far down\n')
    put('harness/bin/ticket', 'echo\n')
    put('docs/features/README.md', '# Features\n')
    put('docs/adr/0001.md', 'not of these\n')
    put('package.json', '{}\n')
    git('add', '.')
    git('commit', '-m', 'one')
    const commit = git('rev-parse', '--short=7', 'HEAD')
    put('src/main/index.ts', 'new\n')
    git('commit', '-am', 'two')
    // The build of an Update may be under way there.
    put('src/main/index.ts', 'changed\n')
    put('src/untracked.ts', 'x\n')
    const state = (): string[] => [git('rev-parse', 'HEAD'), git('symbolic-ref', 'HEAD'), git('status', '--porcelain'), git('for-each-ref'), readFileSync(join(clone(), '.git', 'index')).toString('hex'), JSON.stringify(filesOf(join(clone(), 'src')))]
    const before = state()

    const ready = await sources({ commit })
    expect(ready).toBe(join(folder(), commit))
    expect(filesOf(ready)).toEqual({ 'src/main/index.ts': 'old\n', [LONG]: 'far down\n', 'harness/bin/ticket': 'echo\n', 'docs/features/README.md': '# Features\n' })
    expect(state()).toEqual(before)
    expect(asked).toEqual([])

    // Another build: one commit is kept. What is there already is not fetched again.
    const next = git('rev-parse', '--short=7', 'HEAD')
    await sources({ commit: next })
    writeFileSync(join(folder(), next, 'src', 'main', 'index.ts'), 'as it was left\n')
    await sources({ commit: next })
    expect(readdirSync(folder())).toEqual([next])
    expect(filesOf(folder())[`${next}/src/main/index.ts`]).toBe('as it was left\n')
  })

  it('come from GitHub when the clone has no such commit, or not all of its files', async () => {
    mkdirSync(clone(), { recursive: true })
    git('init')
    put('src/a.ts', 'a\n')
    git('add', '.')
    git('commit', '-m', 'one')
    archive = gzipSync(tar({ name: 'worfy-71e3506/src/a.ts', text: 'of GitHub\n' }))
    expect(filesOf(await sources())).toEqual({ 'src/a.ts': 'of GitHub\n' })

    const commit = git('rev-parse', '--short=7', 'HEAD')
    const blob = git('rev-parse', 'HEAD:src/a.ts')
    removeTestTree(join(clone(), '.git', 'objects', blob.slice(0, 2)))
    expect(filesOf(await sources({ commit }))).toEqual({ 'src/a.ts': 'of GitHub\n' })
    expect(asked).toEqual(['71e3506', commit].map((each) => `https://codeload.github.com/IDSAD-XL/worfy/tar.gz/${each}`))
  })
})

describe('out of an archive', () => {
  const HOSTILE: Entry[] = [
    { name: '../x', text: 'out' },
    { name: 'worfy-71e3506/../../x', text: 'out' },
    { name: 'worfy-71e3506/src/../../../x', text: 'out' },
    { name: 'worfy-71e3506/src/..\\..\\x', text: 'out' },
    { name: 'worfy-71e3506/src/C:x', text: 'out' },
    { name: '/src/x', text: 'out' },
    { name: 'x', prefix: 'worfy-71e3506/src/..', text: 'out' },
    { name: 'worfy-71e3506/src/link', type: '2', link: '../../../..' },
    { name: 'worfy-71e3506/src/link/x', text: 'in a folder' },
    { name: 'worfy-71e3506/src/hard', type: '1', link: '/etc/hosts' },
    { name: 'attributes', type: 'x', text: attribute('path', 'worfy-71e3506/src/../../../x') },
    { name: 'worfy-71e3506/src/renamed', text: 'out' },
    { name: 'long', type: 'L', text: '/src/x\0' },
    { name: 'worfy-71e3506/src/renamed', text: 'out' },
  ]

  it('of GitHub: only plain files under the three folders are written, and nothing outside', async () => {
    archive = gzipSync(tar({ name: 'comment', type: 'g', text: attribute('comment', '71e3506') }, { name: 'worfy-71e3506/', type: '5' }, ...HOSTILE, { name: 'worfy-71e3506/README.md', text: 'no' }, { name: 'worfy-71e3506/src/a.ts', text: 'a\n' }))
    const ready = await sources()
    expect(filesOf(ready)).toEqual({ 'src/a.ts': 'a\n', 'src/link/x': 'in a folder' })
    expect(Object.keys(filesOf(root)).filter((file) => !file.startsWith('insights/source/71e3506/'))).toEqual(['gitconfig'])
    expect(asked).toEqual(['https://codeload.github.com/IDSAD-XL/worfy/tar.gz/71e3506'])
  })

  it.each([1, 7, 511, 513, 100_000])('in pieces of %i bytes', async (size) => {
    const long = `src/${'deep/'.repeat(30)}a.ts`
    const bytes = tar({ name: 'src/empty.ts' }, { name: 'src/block.ts', text: 'b'.repeat(512) }, { name: 'a.ts', prefix: 'src/deep', text: 'prefix' }, { name: 'x', type: 'x', text: attribute('mtime', '1') + attribute('path', long) }, { name: 'cut', text: 'long' }, { name: 'src/last.ts', text: 'l' })
    const to = join(root, 'to')
    await unpackSources(pieces(bytes, size), to)
    expect(filesOf(to)).toEqual({ 'src/empty.ts': '', 'src/block.ts': 'b'.repeat(512), 'src/deep/a.ts': 'prefix', [long]: 'long', 'src/last.ts': 'l' })
  })

  it.each([
    ['is cut off', () => gzipSync(tar({ name: 'w/src/a.ts', text: 'a'.repeat(2_000) }).subarray(0, 1_500))],
    ['is no gzip', () => Buffer.from('<html>')],
    ['is no tar', () => gzipSync(Buffer.alloc(2_048, 'x'))],
    ['has none of the sources', () => gzipSync(tar({ name: 'w/README.md', text: 'x' }))],
  ])('that %s: nothing stays, and the sources of before are kept', async (_name, bytes) => {
    mkdirSync(join(folder(), '1111111', 'src'), { recursive: true })
    archive = bytes()
    await expect(sources()).rejects.toThrow()
    expect(readdirSync(folder())).toEqual(['1111111'])
  })

  it('larger than it may be, packed or not', async () => {
    archive = gzipSync(tar({ name: 'w/src/a.ts', text: 'a' }))
    // By its name: app.log says that and never a message, which may quote a path.
    await expect(sources({ bytesMax: archive.length - 1 })).rejects.toThrow(expect.objectContaining({ name: 'ArchiveTooLarge' }))
    await expect(unpackSources(pieces(tar({ name: 'src/a.ts', text: 'a'.repeat(100) }), 512), join(root, 'to'), { bytesMax: 99 })).rejects.toThrow(ArchiveTooLarge)
    expect(await sources({ bytesMax: archive.length })).toBe(join(folder(), '71e3506'))
  })

  it('as large as the repository is today comes from GitHub: most of it are files nobody needs here', async () => {
    const MiB = 1024 * 1024
    const [size, piece] = [205, gzipSync(Buffer.alloc(MiB, 'x'), { level: 0 })]
    const picture = tar({ name: 'w/design/film.mov' }).subarray(0, 512)
    picture.write(`${(size * MiB).toString(8).padStart(11, '0')}\0`, 124)
    async function* packed(): AsyncGenerator<Uint8Array> {
      yield gzipSync(picture)
      for (let index = 0; index < size; index += 1) yield piece
      yield gzipSync(tar({ name: 'w/src/a.ts', text: 'a\n' }))
    }
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    expect(filesOf(await sources({ fetch: () => Promise.resolve(new Response(ReadableStream.from(packed()))) }))).toEqual({ 'src/a.ts': 'a\n' })
    // Time for that at 3 Mbit a second.
    expect(timeout.mock.calls).toEqual([[10 * 60_000]])
    timeout.mockRestore()
  })

  it('of too many files: empty ones have no size that would tell', async () => {
    const files = (count: number): Entry[] => Array.from({ length: count }, (_, index) => ({ name: `src/${index}.ts` }))
    await expect(unpackSources(pieces(tar(...files(4)), 512), join(root, 'to'), { filesMax: 3 })).rejects.toThrow(ArchiveTooLarge)
    await unpackSources(pieces(tar(...files(3)), 512), join(root, 'as-many'), { filesMax: 3 })
    expect(Object.keys(filesOf(join(root, 'as-many')))).toHaveLength(3)
  })

  it('that never comes to its end: the switch cuts it off', async () => {
    archive = 'never'
    const abort = new AbortController()
    const coming = sources({ signal: abort.signal })
    await vi.waitFor(() => expect(asked).toHaveLength(1), { timeout: ms(10_000) })
    abort.abort()
    await expect(coming).rejects.toThrow()
    expect(existsSync(join(folder(), '71e3506'))).toBe(false)
  })
})
