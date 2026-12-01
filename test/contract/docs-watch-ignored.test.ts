// Docs watch over real folders while `pnpm install`, git and a build write into node_modules, .git
// and out (worfy-perf ticket 08). Before the ticket one recursive fs.watch of the Project's root
// heard every such write, and JavaScript on the main thread dropped it by name: thousands of calls a
// second during an install. Now only the root itself and the folders the documents live in are
// watched (watchRootFolders), so those writes never reach JavaScript, nor do the writes of an agent
// in src/; the documents are followed as before, a documents folder that appears at the top of the
// root included.
//
// Windows: the watch of the root itself is not recursive, and Windows reports a change of a folder
// directly under it when an entry is made in that folder (the folder's write time). Such an event
// names the folder itself, nothing below it, and is dropped before any work; the case below counts
// it apart. Writes deeper in the folder give none. Not measured on Windows when written: the CI job
// on Windows is the first run of this case there.
import { mkdirSync, mkdtempSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DocsWatcher, SKIPPED_FOLDERS, type Docs } from '../../src/main/docs/watch'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

/**
 * Each event Node hands to JavaScript through `fs.watch` of the app's code, by the path watched and the name it
 * carries: the watch the docs watch makes by default, as the app runs it, is counted here.
 */
const counted = vi.hoisted(() => ({ heard: [] as { folder: string; name: string | null }[] }))
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  const watch = (path: string, options: { recursive?: boolean }, listener: (event: string, name: string | Buffer | null) => void): ReturnType<typeof actual.watch> =>
    actual.watch(path, options, (event, name) => {
      counted.heard.push({ folder: String(path), name: name === null ? null : String(name) })
      listener(event, name)
    })
  return { ...actual, watch }
})

const WINDOWS = process.platform === 'win32'
/** How many files the writes put into the skipped folders, all three together. */
const FILES = 10_000
/** The folders made directly in each skipped folder, which every file goes below. */
const FIRST_LEVEL = 'deep'
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const until = (done: () => void): Promise<void> => vi.waitFor(done, { timeout: ms(10_000), interval: 20 })

let dir: string
let root: string
const closers: (() => unknown)[] = []

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-docs-ignored-')))
  root = join(dir, 'project')
  mkdirSync(join(root, 'docs', 'adr'), { recursive: true })
  mkdirSync(join(root, 'src'))
  writeFileSync(join(root, 'HANDOFF.md'), '# handoff\n')
  writeFileSync(join(root, 'docs', 'adr', '0001-first.md'), '# 0001 First\n\nStatus: accepted\n')
})

afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close()
  removeTestTree(dir)
})

/** Writes FILES files below the skipped folders of the root, a few hundred at a time, as an install does. */
async function writeNoise(): Promise<void> {
  const paths: string[] = []
  for (let n = 0; n < FILES; n++) {
    const folder = SKIPPED_FOLDERS[n % SKIPPED_FOLDERS.length]!
    paths.push(join(root, folder, FIRST_LEVEL, `pkg-${n % 100}`, `file-${n}.js`))
  }
  for (let at = 0; at < paths.length; at += 250) {
    const batch = paths.slice(at, at + 250)
    await Promise.all(batch.map((path) => mkdir(join(path, '..'), { recursive: true })))
    await Promise.all(batch.map((path) => writeFile(path, 'module.exports = 1\n')))
  }
}

async function start(extra: { productDir?: readonly string[] } = {}): Promise<{ watcher: DocsWatcher; changes: Docs[] }> {
  const changes: Docs[] = []
  const watcher = await DocsWatcher.start({ root, onChange: (docs) => changes.push(docs), ...extra })
  closers.push(() => watcher.close())
  return { watcher, changes }
}

describe('docs watch and the folders it skips, real folders', () => {
  it(`${FILES} files written into node_modules, .git and out, and 100 into src, give no call of an event handler in JavaScript through the app's own watch; the same writes reach a watch of the whole root`, async () => {
    // The three folders are there before the watch, as in a repository after its first install and build.
    for (const folder of SKIPPED_FOLDERS) mkdirSync(join(root, folder))
    const changes: Docs[] = []
    // The watch of the app: no `watch` option, so the default one, through the fs.watch counted above.
    const watcher = await DocsWatcher.start({ root, onChange: (docs) => changes.push(docs) })
    closers.push(() => watcher.close())
    // The watch before ticket 08, on the same writes, through Node's own fs.watch (not counted): proof that the writes
    // make events a watch of the root hears.
    const { watch: realWatch } = await vi.importActual<typeof import('node:fs')>('node:fs')
    const whole: (string | null)[] = []
    const control = realWatch(root, { recursive: true }, (_event, name) => whole.push(name === null ? null : String(name)))
    closers.push(() => control.close())
    const heard = (file: string): boolean => counted.heard.some(({ name }) => name?.endsWith(file) === true)
    // Past the reads that follow the start of the watch, so its stream runs. Then a file in a watched folder: once it is
    // heard, every event of what came before it is in (each system hands its events over in order), the late ones of the
    // three folders' own creation included, and the count starts from nothing.
    await pause(1200)
    writeFileSync(join(root, 'docs', 'before.txt'), 'before the writes\n')
    await until(() => expect(heard('before.txt')).toBe(true))
    counted.heard.length = 0

    await writeNoise()
    // An agent at work in src/: not a documents folder, not watched either.
    for (let n = 0; n < 100; n++) writeFileSync(join(root, 'src', `code-${n}.ts`), `export const n = ${n}\n`)
    // A file in a watched folder after the writes: once the app's watch has heard it, the events of the writes are in.
    writeFileSync(join(root, 'docs', 'sentinel.txt'), 'after the writes\n')
    await until(() => expect(heard('sentinel.txt')).toBe(true))
    // The control watch heard the writes: a name below a skipped folder, or — on Windows, whose buffer of one
    // recursive watch overflows under 10 000 writes and then drops the rest, the sentinel too (CI run 46741696331) —
    // the event without a name that says so.
    await until(() => expect(whole.some((name) => name === null || SKIPPED_FOLDERS.some((folder) => name.startsWith(`${folder}${sep}`)))).toBe(true))

    // An event of the writes: its path under the root starts with a skipped folder or src.
    const noise = counted.heard.filter(({ folder, name }) => {
      const path = name === null ? relative(root, folder) : join(relative(root, folder), name)
      return [...SKIPPED_FOLDERS, 'src'].includes(path.split(sep)[0]!.toLowerCase())
    })
    if (WINDOWS) {
      // Only the folders' own write time, at the watch of the root: never a name below a skipped folder or src.
      expect(noise.filter(({ folder, name }) => folder !== root || name === null || ![...SKIPPED_FOLDERS, 'src'].includes(name))).toEqual([])
      expect(noise.length).toBeLessThanOrEqual(SKIPPED_FOLDERS.length * 4 + 100 * 4)
    } else {
      expect({ calls: noise.length, first: noise.slice(0, 3) }).toEqual({ calls: 0, first: [] })
    }
    expect(changes).toEqual([])
  })

  it('a change of HANDOFF.md, then of an ADR, is seen as before', async () => {
    const { watcher, changes } = await start()
    const first = watcher.current.adrs[0]?.version
    const handoff = watcher.current.handoff?.version
    // Past the reads that follow the start: from here only an event of the watch asks for a read.
    await pause(1200)
    writeFileSync(join(root, 'HANDOFF.md'), '# handoff, changed\n')
    await until(() => expect(changes.at(-1)?.handoff?.version ?? handoff).not.toBe(handoff))
    expect(changes.at(-1)?.adrs[0]?.version).toBe(first)
    writeFileSync(join(root, 'docs', 'adr', '0001-first.md'), '# 0001 First\n\nStatus: accepted\n\nChanged.\n')
    await until(() => expect(changes.at(-1)?.adrs[0]?.version ?? first).not.toBe(first))
  })

  it.skipIf(process.platform === 'linux')('a folder Docs, docs in another case on a disk that ignores case, holds no document and is not watched', async () => {
    renameSync(join(root, 'docs'), join(root, 'Docs'))
    const { watcher } = await start()
    // resolveDocPath reads an ADR only from docs spelled so, by its real path: as before ticket 08.
    expect(watcher.current.adrs).toEqual([])
    await pause(1200)
    counted.heard.length = 0
    writeFileSync(join(root, 'Docs', 'adr', '0001-first.md'), '# 0001 First\n\nStatus: accepted\n\nChanged.\n')
    writeFileSync(join(root, 'HANDOFF.md'), '# handoff, changed\n')
    await until(() => expect(counted.heard.some(({ name }) => name === 'HANDOFF.md')).toBe(true))
    expect(counted.heard.filter(({ folder }) => folder !== root)).toEqual([])
  })

  it('the documents folder that appears at the top of the root is watched: an ADR written into it is seen, and so is its later change', async () => {
    removeTestTree(join(root, 'docs'))
    const { watcher, changes } = await start()
    expect(watcher.current.adrs).toEqual([])
    await pause(1200)
    mkdirSync(join(root, 'docs', 'adr'), { recursive: true })
    writeFileSync(join(root, 'docs', 'adr', '0002-second.md'), '# 0002 Second\n\nStatus: accepted\n')
    await until(() => expect(changes.at(-1)?.adrs.map(({ number }) => number)).toEqual(['0002']))
    const version = changes.at(-1)!.adrs[0]!.version
    // Past the reads that follow a new folder: a read after this comes from an event below the folder.
    await pause(1200)
    writeFileSync(join(root, 'docs', 'adr', '0002-second.md'), '# 0002 Second\n\nStatus: accepted\n\nChanged.\n')
    await until(() => expect(changes.at(-1)?.adrs[0]?.version ?? version).not.toBe(version))
  })

  it('the documents folder removed and made again is followed again', async () => {
    const { changes } = await start()
    await pause(1200)
    removeTestTree(join(root, 'docs'))
    await until(() => expect(changes.at(-1)?.adrs).toEqual([]))
    await pause(1200)
    mkdirSync(join(root, 'docs', 'adr'), { recursive: true })
    writeFileSync(join(root, 'docs', 'adr', '0003-third.md'), '# 0003 Third\n\nStatus: accepted\n')
    await until(() => expect(changes.at(-1)?.adrs.map(({ number }) => number)).toEqual(['0003']))
    const version = changes.at(-1)!.adrs[0]!.version
    await pause(1200)
    writeFileSync(join(root, 'docs', 'adr', '0003-third.md'), '# 0003 Third\n\nStatus: accepted\n\nChanged.\n')
    await until(() => expect(changes.at(-1)?.adrs[0]?.version ?? version).not.toBe(version))
  })
})
