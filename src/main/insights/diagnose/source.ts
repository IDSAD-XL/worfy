// The sources of the build that runs, for a model that looks for the cause of an error of worfy (worfy-insights ticket 06):
// `insights/source/<commit>/` with `src/`, `harness/` and `docs/features/`, which are public. One commit is kept.
//
// They come from the clone of the Update when it has the commit: `git archive` only reads it, so its HEAD, its files and its
// index stay as they are, and nothing is fetched. Else from GitHub, as the archive of that commit.
//
// Both are a tar, read here and not by the system's `tar`: only a plain file goes to the disk, and only under the three
// folders. A link, a path with `..`, an absolute one and any other entry is passed over, so nothing is written elsewhere.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { createGunzip } from 'node:zlib'
import { UPDATE_REPO } from '../../../shared/ipc/update'
import { removeTreeAsync } from '../../storage/remove'
import { gitEnv } from '../names'

export const SOURCE_FOLDERS = ['src', 'harness', 'docs/features'] as const
/** The most that is downloaded, and how long it may take: the whole repository, with 205 MB at the end of 2026, comes for the three folders. */
const DOWNLOAD_BYTES_MAX = 400 * 1024 * 1024
const DOWNLOAD_MS = 10 * 60_000
/** The most that is written: today it is a third of it. Files are counted too, for an empty one has no size. */
const WRITTEN_BYTES_MAX = 150 * 1024 * 1024
const WRITTEN_FILES_MAX = 40_000
/** The attributes of an entry: a longer block is no archive of git. */
const ATTRIBUTES_MAX = 1024 * 1024
const BLOCK = 512

export interface SourceOptions {
  /** <data folder>/insights/source. */
  folder: string
  /** The clone of the Update, which may not be there. */
  clone: string
  commit: string
  signal: AbortSignal
  fetch?: typeof fetch
  bytesMax?: number
}

/** An archive past one of the limits above. Its name is what app.log says of it (reasonOf, ../collect.ts). */
export class ArchiveTooLarge extends Error {
  override readonly name = 'ArchiveTooLarge'
}

/** Whether `path`, as an archive or a model names it, is of a file in one of the three folders. */
export const isSourcePath = (path: string): boolean =>
  SOURCE_FOLDERS.some((folder) => path.startsWith(`${folder}/`)) && path.split('/').every((part) => part !== '' && part !== '.' && part !== '..' && !/[\\:\p{Cc}]/u.test(part))

/** Reads `length` bytes at a time of what comes in pieces of any size. */
class Bytes {
  private readonly pieces: AsyncIterator<Uint8Array>
  private rest: Uint8Array = new Uint8Array(0)

  constructor(stream: AsyncIterable<Uint8Array>) {
    this.pieces = stream[Symbol.asyncIterator]()
  }

  /** The next bytes, piece by piece. Throws when the stream ends before. */
  async *next(length: number): AsyncGenerator<Uint8Array> {
    for (let left = length; left > 0; ) {
      if (this.rest.length === 0) {
        const piece = await this.pieces.next()
        if (piece.done === true) throw new Error('the archive ended early')
        this.rest = piece.value
        continue
      }
      const taken = this.rest.subarray(0, left)
      this.rest = this.rest.subarray(taken.length)
      left -= taken.length
      yield taken
    }
  }

  async read(length: number): Promise<Buffer> {
    const taken: Uint8Array[] = []
    for await (const piece of this.next(length)) taken.push(piece)
    return Buffer.concat(taken)
  }

  async skip(length: number): Promise<void> {
    const pieces = this.next(length)
    while ((await pieces.next()).done !== true) continue
  }
}

const textAt = (header: Buffer, from: number, length: number): string => {
  const field = header.subarray(from, from + length)
  const end = field.indexOf(0)
  return field.toString('utf8', 0, end === -1 ? length : end)
}

/** The path of the records `<length> <key>=<value>\n` before an entry whose own field has no room for it. */
function pathOf(attributes: Buffer): string | undefined {
  let path: string | undefined
  for (let at = 0; at < attributes.length; ) {
    const length = Number.parseInt(attributes.toString('latin1', at, at + 20), 10)
    if (!(length > 0)) break
    const record = attributes.toString('utf8', at, at + length - 1)
    const [, key, value] = /^\d+ ([^=]+)=([\s\S]*)$/.exec(record) ?? []
    if (key === 'path') path = value
    at += length
  }
  return path
}

/**
 * Writes the sources in the tar `stream` into the folder `to`; `inside`: they lie in one folder of the archive. Throws when
 * the archive does not come to its end, has none of them, or is larger than it may be.
 */
export async function unpackSources(stream: AsyncIterable<Uint8Array>, to: string, { inside = false, bytesMax = WRITTEN_BYTES_MAX, filesMax = WRITTEN_FILES_MAX } = {}): Promise<void> {
  const bytes = new Bytes(stream)
  let long: string | undefined
  let written = 0
  let files = 0
  for (;;) {
    const header = await bytes.read(BLOCK)
    if (header.every((byte) => byte === 0)) break
    const size = Number.parseInt(textAt(header, 124, 12).trim(), 8)
    if (!Number.isSafeInteger(size) || size < 0) throw new Error('this is no archive')
    const padding = (BLOCK - (size % BLOCK)) % BLOCK
    const type = String.fromCharCode(header[156]!)
    // `x`: the attributes of the next entry; `L`: its path, as GNU tar writes a long one.
    if (type === 'x' || type === 'L') {
      if (size > ATTRIBUTES_MAX) throw new Error('this is no archive')
      const said = await bytes.read(size)
      long = type === 'L' ? textAt(said, 0, size) : (pathOf(said) ?? long)
      await bytes.skip(padding)
      continue
    }
    const prefix = textAt(header, 257, 5) === 'ustar' ? textAt(header, 345, 155) : ''
    const named = long ?? (prefix === '' ? textAt(header, 0, 100) : `${prefix}/${textAt(header, 0, 100)}`)
    long = undefined
    const path = inside && !named.startsWith('/') ? named.slice(named.indexOf('/') + 1) : named
    if ((type !== '0' && type !== '\0') || !isSourcePath(path)) {
      await bytes.skip(size + padding)
      continue
    }
    written += size
    files += 1
    if (written > bytesMax || files > filesMax) throw new ArchiveTooLarge()
    const file = join(to, ...path.split('/'))
    await mkdir(join(file, '..'), { recursive: true })
    await writeFile(file, await bytes.read(size))
    await bytes.skip(padding)
  }
  if (files === 0) throw new Error('the archive has none of the sources')
}

// `core.autocrlf`: as on Windows, where git would else write other line ends than GitHub has.
const gitOf = (clone: string, args: readonly string[], signal: AbortSignal) =>
  spawn('git', ['-C', clone, '-c', 'core.fsmonitor=false', '-c', 'core.autocrlf=false', ...args], { env: { ...gitEnv(), GIT_NO_LAZY_FETCH: '1' }, signal, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })

/** Whether the clone has the commit; false when git does not say so. */
function hasCommit({ clone, commit, signal }: SourceOptions): Promise<boolean> {
  // Without a repository there git would look for one in the folders above.
  if (!existsSync(join(clone, '.git'))) return Promise.resolve(false)
  return new Promise((resolve) => {
    const git = gitOf(clone, ['cat-file', '-e', `${commit}^{commit}`], signal)
    git.stdout.resume()
    git.on('error', () => resolve(false)).on('close', (code) => resolve(code === 0))
  })
}

async function fromClone({ clone, commit, signal }: SourceOptions, to: string): Promise<void> {
  const git = gitOf(clone, ['archive', '--format=tar', commit, ...SOURCE_FOLDERS], signal)
  // Its end shows in the stream; without a listener an error would end worfy.
  git.on('error', () => undefined)
  try {
    await unpackSources(git.stdout, to)
  } finally {
    git.kill()
  }
}

async function* limited(stream: AsyncIterable<Uint8Array>, max: number): AsyncGenerator<Uint8Array> {
  let read = 0
  for await (const piece of stream) {
    read += piece.length
    if (read > max) throw new ArchiveTooLarge()
    yield piece
  }
}

async function fromGitHub({ commit, signal, fetch: doFetch = fetch, bytesMax = DOWNLOAD_BYTES_MAX }: SourceOptions, to: string): Promise<void> {
  const until = AbortSignal.any([signal, AbortSignal.timeout(DOWNLOAD_MS)])
  const response = await doFetch(`https://codeload.github.com/${UPDATE_REPO}/tar.gz/${commit}`, { redirect: 'error', signal: until })
  if (!response.ok || response.body === null) throw new Error(`GitHub answered ${response.status}`)
  const packed = Readable.from(limited(response.body, bytesMax))
  const tar = createGunzip()
  packed.on('error', (error) => tar.destroy(error))
  try {
    await unpackSources(packed.pipe(tar), to, { inside: true })
  } finally {
    packed.destroy()
    tar.destroy()
  }
}

/** The folder with the sources of `commit`, which are fetched when they are not here yet. Throws when they cannot be had. */
export async function sourcesOf(options: SourceOptions): Promise<string> {
  const { folder, commit, signal } = options
  const ready = join(folder, commit)
  if (!existsSync(ready)) {
    const half = join(folder, `.${commit}.half`)
    const empty = async (): Promise<void> => {
      await removeTreeAsync(half)
      await mkdir(half, { recursive: true, mode: 0o700 })
    }
    try {
      await empty()
      // The clone may have the commit and not all of its files.
      const cloned = (await hasCommit(options)) && (await fromClone(options, half).then(() => true, () => false))
      if (!cloned) {
        signal.throwIfAborted()
        await empty()
        await fromGitHub(options, half)
      }
      signal.throwIfAborted()
      await rename(half, ready)
    } catch (error) {
      await removeTreeAsync(half).catch(() => undefined)
      throw error
    }
  }
  for (const name of await readdir(folder)) if (name !== commit) await removeTreeAsync(join(folder, name))
  return ready
}
