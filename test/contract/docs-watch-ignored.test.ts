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
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DocsWatcher, SKIPPED_FOLDERS, watchRootFolders, type Docs } from '../../src/main/docs/watch'
import { watchWithNode, type NodeWatch } from '../../src/main/watch-gone'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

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
  it(`${FILES} files written into node_modules, .git and out, and 100 into src, give no call of an event handler in JavaScript; the same writes reach a watch of the whole root`, async () => {
    // The three folders are there before the watch, as in a repository after its first install and build.
    for (const folder of SKIPPED_FOLDERS) mkdirSync(join(root, folder))
    /** Each event the system hands to JavaScript, by the folder watched and the name it carries. */
    const heard: { folder: string; name: string | null }[] = []
    const counted: NodeWatch = (path, recursive, onEvent, onError) =>
      watchWithNode(
        path,
        recursive,
        (name, event) => {
          heard.push({ folder: path, name })
          onEvent(name, event)
        },
        onError,
      )
    const changes: Docs[] = []
    const watcher = await DocsWatcher.start({ root, onChange: (docs) => changes.push(docs), watch: watchRootFolders({ watch: counted }) })
    closers.push(() => watcher.close())
    // The watch before ticket 08, on the same writes: proof that they make events a watch of the root hears.
    const whole: (string | null)[] = []
    const control = watchWithNode(root, true, (name) => whole.push(name), () => undefined)
    closers.push(() => control.close())
    // Past the reads that follow the start of the watch, so its stream runs.
    await pause(1200)

    await writeNoise()
    // An agent at work in src/: not a documents folder, not watched either.
    for (let n = 0; n < 100; n++) writeFileSync(join(root, 'src', `code-${n}.ts`), `export const n = ${n}\n`)
    // A file in a watched folder after the writes: once both watches have heard it, the events of the writes are in.
    writeFileSync(join(root, 'docs', 'sentinel.txt'), 'after the writes\n')
    await until(() => {
      expect(heard.some(({ name }) => name?.endsWith('sentinel.txt'))).toBe(true)
      expect(whole.some((name) => name?.endsWith('sentinel.txt'))).toBe(true)
    })

    // An event of the writes: its path under the root starts with a skipped folder. Others (the folders made before the
    // watch, the sentinel) are not counted here.
    const noise = heard.filter(({ folder, name }) => {
      const path = name === null ? relative(root, folder) : join(relative(root, folder), name)
      return [...SKIPPED_FOLDERS, 'src'].includes(path.split(sep)[0]!.toLowerCase())
    })
    if (WINDOWS) {
      // Only the folders' own write time, at the watch of the root: never a name below a skipped folder.
      expect(noise.filter(({ folder, name }) => folder !== root || name === null || ![...SKIPPED_FOLDERS, 'src'].includes(name))).toEqual([])
      expect(noise.length).toBeLessThanOrEqual(SKIPPED_FOLDERS.length * 4 + 100 * 4)
    } else {
      expect({ calls: noise.length, first: noise.slice(0, 3) }).toEqual({ calls: 0, first: [] })
    }
    expect(whole.filter((name) => name === null || SKIPPED_FOLDERS.some((folder) => name.startsWith(`${folder}${sep}`))).length).toBeGreaterThan(0)
    expect(changes).toEqual([])
  })

  it('a change of an ADR and of HANDOFF.md is seen as before', async () => {
    const { watcher, changes } = await start()
    const adr = (): string | undefined => watcher.current.adrs[0]?.version
    const first = adr()
    const handoff = watcher.current.handoff?.version
    await pause(1200)
    writeFileSync(join(root, 'docs', 'adr', '0001-first.md'), '# 0001 First\n\nStatus: accepted\n\nChanged.\n')
    await until(() => expect(changes.at(-1)?.adrs[0]?.version).not.toBe(first))
    writeFileSync(join(root, 'HANDOFF.md'), '# handoff, changed\n')
    await until(() => expect(changes.at(-1)?.handoff?.version).not.toBe(handoff))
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
    await until(() => expect(changes.at(-1)?.adrs[0]?.version).not.toBe(version))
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
    await until(() => expect(changes.at(-1)?.adrs[0]?.version).not.toBe(version))
  })
})
