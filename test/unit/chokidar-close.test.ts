// closeForGood on a real chokidar watch (worfy-windows tickets 75 and 76). chokidar 5.0.0 calls
// add() on a watcher it has already closed (its `_remove`, after a failed stat of a removed file),
// and add() sets `closed` back to false and opens fs.watch handles nobody closes again. The removal
// that makes chokidar do it is a race (test/contract/workflow-branches-handles.test.ts runs it); here
// the late add() is called directly, as chokidar does, so both parts of the helper are checked on
// every system and every run.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { watch, type FSWatcher } from 'chokidar'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CLOSE_SLICE_MS, closeForGood } from '../../src/main/chokidar-close'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))
/** The handles of fs.watch this process holds. */
const fsWatches = (): number => process.getActiveResourcesInfo().filter((resource) => resource === 'FSEventWrap').length

const dirs: string[] = []
const opened: FSWatcher[] = []
afterEach(async () => {
  // A watch the helper failed to keep closed must not outlive its test.
  await Promise.all(opened.splice(0).map((watcher) => watcher.close()))
  for (const dir of dirs.splice(0)) removeTestTree(dir)
})

async function watched(): Promise<{ watcher: FSWatcher; folder: string; before: number }> {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-chokidar-close-')))
  dirs.push(dir)
  const folder = join(dir, 'watched')
  mkdirSync(folder)
  writeFileSync(join(folder, 'main'), 'a\n')
  const before = fsWatches()
  const watcher = watch(folder, { ignoreInitial: true })
  opened.push(watcher)
  await new Promise<void>((done) => watcher.once('ready', () => done()))
  return { watcher, folder, before }
}

describe('closeForGood keeps a chokidar watch closed', () => {
  it('an add() after the close, as chokidar makes from a failed stat, opens no fs.watch and leaves the watch closed', async () => {
    const { watcher, folder, before } = await watched()
    expect(fsWatches()).toBeGreaterThan(before)
    await closeForGood(watcher)
    // Node gives a closed handle back on a later turn of the event loop.
    await vi.waitFor(() => expect(fsWatches()).toBe(before), { timeout: ms(2000), interval: 10 })

    watcher.add(folder)
    // chokidar's add() opens its handles after a stat: give it the time, times the run's multiplier.
    await pause(ms(200))
    expect(watcher.closed).toBe(true)
    expect(fsWatches()).toBe(before)
  })

  it("an 'error' after the close, from a walk chokidar had still running, throws nowhere", async () => {
    const { watcher } = await watched()
    await closeForGood(watcher)
    // chokidar's close() removes every listener; an 'error' event with no listener throws.
    expect(() => watcher.emit('error', new Error('EPERM: operation not permitted, realpath'))).not.toThrow()
  })
})

describe('closeForGood gives the event loop back while it closes (worfy-polish ticket 250)', () => {
  // The handles an earlier test closed are given back on a later turn: none left before a test counts its own.
  beforeEach(() => vi.waitFor(() => expect(fsWatches()).toBe(0), { timeout: ms(2000), interval: 10 }))

  /** A closer of a handle that takes `took` ms, as closing a folder's handle does on macOS with many folders watched. */
  const slowCloser = (log: string[], name: string, took: number) => () => {
    const until = performance.now() + took
    while (performance.now() < until) {
      // busy, like the wait for FSEvents
    }
    log.push(name)
  }

  it('closes every handle, with turns of the event loop between runs of at most CLOSE_SLICE_MS', async () => {
    const { watcher, before } = await watched()
    const log: string[] = []
    const count = 12
    for (let n = 0; n < count; n++) watcher._addPathCloser(`/slow-${n}`, slowCloser(log, `close-${n}`, CLOSE_SLICE_MS / 2))
    // One 'turn' entry for every turn of the event loop, until the close is over.
    let closing = true
    const turn = () => {
      log.push('turn')
      if (closing) setImmediate(turn)
    }
    setImmediate(turn)
    await closeForGood(watcher).finally(() => (closing = false))
    expect(log.filter((entry) => entry.startsWith('close-'))).toHaveLength(count)
    // Two closers fill a slice, on a loaded machine too: never more than two of them between two turns. A turn may
    // come before the first one: the folder's own handle closes ahead of them and can fill a slice alone.
    const runs = log.join(' ').split('turn').map((run) => run.split(' ').filter(Boolean).length)
    expect(Math.max(...runs)).toBeLessThanOrEqual(2)
    expect(watcher._closers.size).toBe(0)
    await vi.waitFor(() => expect(fsWatches()).toBe(before), { timeout: ms(2000), interval: 10 })
  })

  it('a second call while the first still closes resolves only once every handle is closed', async () => {
    const { watcher, before } = await watched()
    const log: string[] = []
    const count = 6
    for (let n = 0; n < count; n++) watcher._addPathCloser(`/slow-${n}`, slowCloser(log, `close-${n}`, CLOSE_SLICE_MS / 2))
    const first = closeForGood(watcher)
    // As src/main/workflow/watch.ts does: a watcher still closing is closed again by the close of its whole watch.
    await closeForGood(watcher)
    expect(log).toHaveLength(count)
    await first
    await vi.waitFor(() => expect(fsWatches()).toBe(before), { timeout: ms(2000), interval: 10 })
  })

  it('runs every closer when one fails, and rejects with that failure', async () => {
    const { watcher, before } = await watched()
    const log: string[] = []
    watcher._addPathCloser('/fails', () => {
      throw new Error('close failed')
    })
    watcher._addPathCloser('/after', slowCloser(log, 'after', 0))
    await expect(closeForGood(watcher)).rejects.toThrow('close failed')
    expect(log).toEqual(['after'])
    await vi.waitFor(() => expect(fsWatches()).toBe(before), { timeout: ms(2000), interval: 10 })
  })
})
