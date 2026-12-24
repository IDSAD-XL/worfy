// When the Codex threads changed, as the automatic archive asks it (src/main/vendors/codex/thread-times.ts,
// worfy-polish ticket 411), on the fake app-server (WORFY_CODEX=fake, which test/setup-contract.ts sets), one process per
// Codex folder, each playing a script of its own: the threads of every folder whatever their working directory, null when
// one folder fails or Codex is too slow, no process for a folder that does not exist. The fake runs under scriptNode()
// through the spawn stand-in of codexAskStarter, as in test/contract/codex-history.test.ts; every process a test started
// is killed after it.
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { hasExited } from '../../src/main/agent/session/process'
import { codexAskStarter, type StartCodex } from '../../src/main/vendors/codex/account'
import { codexThreadTimes, type CodexThreadTimesOptions } from '../../src/main/vendors/codex/thread-times'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

const REPO = join(import.meta.dirname, '..', '..')

const roots: string[] = []
const children: ChildProcess[] = []
afterEach(async () => {
  for (const child of children.splice(0)) {
    if (child.pid === undefined || hasExited(child)) continue
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
    child.kill('SIGKILL')
    await exited
  }
  for (const root of roots.splice(0)) removeTestTree(root)
})

function tempRoot(): string {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'worfy-codex-times-'))
  roots.push(root)
  return root
}

/** The reader over Codex folders, each with the script its fake plays; `asked`: the folders a Codex started on. */
function reader(scripts: Record<string, string>, options: CodexThreadTimesOptions = {}) {
  const asked: string[] = []
  const startIn = (home: string): StartCodex => {
    asked.push(home)
    return codexAskStarter({
      runtime: { packaged: false, resourcesPath: '/Resources', platform: process.platform, arch: process.arch },
      appPath: REPO,
      cwd: tempRoot(),
      clientVersion: '9.9.9',
      env: { ...process.env, CODEX_HOME: home, WORFY_CODEX_SCRIPT: scripts[home] },
      spawnProcess: (_file, args, spawnOptions) => {
        const child = spawn(scriptNode(), [...args], spawnOptions)
        children.push(child)
        return child
      },
      log: () => undefined,
    })
  }
  return { asked, times: codexThreadTimes({ homes: async () => Object.keys(scripts), known: async () => true, startIn, log: () => undefined, ...options }) }
}

const FIRST = [
  { sessionId: 'thr_worfy_1', lastAt: new Date(1793000060_000).toISOString() },
  { sessionId: 'thr_other_1', lastAt: new Date(1793000050_000).toISOString() },
  { sessionId: 'thr_cli_1', lastAt: new Date(1793000030_000).toISOString() },
  { sessionId: 'thr_exec_1', lastAt: new Date(1793000020_000).toISOString() },
]

describe('when the Codex threads of the Machine changed', () => {
  it('gives the threads of every Codex folder, of any working directory and page, each with its time, and closes the processes', async () => {
    const [first, account] = [tempRoot(), tempRoot()]
    const { asked, times } = reader({ [first]: 'threads', [account]: 'threads-worktrees' })
    const told = await times()
    expect(told).toEqual(expect.arrayContaining(FIRST))
    // The threads of the account's folder alone.
    expect(told!.length).toBeGreaterThan(FIRST.length)
    expect(asked).toEqual([first, account])
    await vi.waitFor(() => expect(children.map(hasExited)).toEqual([true, true]))
  })

  it('a folder that does not exist starts no Codex; with none there are no threads', async () => {
    const gone = join(tempRoot(), 'no-codex-home')
    const first = tempRoot()
    const { asked, times } = reader({ [gone]: 'threads', [first]: 'threads' })
    expect(await times()).toEqual(FIRST)
    expect(asked).toEqual([first])
    expect(await reader({ [gone]: 'threads' }).times()).toEqual([])
  })

  it('one folder that refuses the list makes the whole answer unknown, logged once per reason', async () => {
    const [first, broken] = [tempRoot(), tempRoot()]
    const log = vi.fn()
    // The script waits for thread/read, so the fake refuses thread/list.
    const { times } = reader({ [first]: 'threads', [broken]: 'thread-read' }, { log })
    expect(await times()).toBeNull()
    expect(await times()).toBeNull()
    expect(log).toHaveBeenCalledTimes(1)
  })

  it('a list of folders that may lack one is unknown, and starts no Codex', async () => {
    const { asked, times } = reader({ [tempRoot()]: 'threads' }, { known: async () => false })
    expect(await times()).toBeNull()
    expect(asked).toEqual([])
  })

  it('a Codex that hangs: unknown once the wait is over, and no second one starts beside it; its late end lets the next ask start', async () => {
    let release: (error: Error) => void = () => undefined
    const startIn = vi.fn((): StartCodex => () => new Promise((_, reject) => (release = reject)))
    const { times } = reader({ [tempRoot()]: 'threads' }, { startIn, waitMs: 20 })
    expect(await times()).toBeNull()
    expect(await times()).toBeNull()
    expect(startIn).toHaveBeenCalledTimes(1)
    release(new Error('closed'))
    await vi.waitFor(async () => {
      expect(await times()).toBeNull()
      expect(startIn).toHaveBeenCalledTimes(2)
    })
  })

  it('one folder fails while Codex of another hangs: unknown at once, and no process starts beside the hanging one', async () => {
    const [broken, hanging] = [tempRoot(), tempRoot()]
    let release: (error: Error) => void = () => undefined
    const startIn = vi.fn((home: string): StartCodex => () => (home === broken ? Promise.reject(new Error('refused')) : new Promise((_, reject) => (release = reject))))
    const { times } = reader({ [broken]: '', [hanging]: '' }, { startIn })
    expect(await times()).toBeNull()
    // As the next Projects of a tick ask.
    expect([await times(), await times()]).toEqual([null, null])
    expect(startIn.mock.calls).toEqual([[broken], [hanging]])
    release(new Error('closed'))
    await vi.waitFor(async () => {
      await times()
      expect(startIn).toHaveBeenCalledTimes(4)
    })
  })

  it('the answer does not wait for the process to close; until it has, the same answer serves and no second process starts', async () => {
    let closed: () => void = () => undefined
    const startIn = vi.fn((): StartCodex => async () => ({
      request: async () => ({ data: [{ id: 't', updatedAt: 10 }], nextCursor: null }) as never,
      onExit: () => undefined,
      close: () => new Promise<void>((resolve) => (closed = resolve)),
    }))
    const { times } = reader({ [tempRoot()]: '' }, { startIn, waitMs: ms(500) })
    const told = [{ sessionId: 't', lastAt: new Date(10_000).toISOString() }]
    expect(await times()).toEqual(told)
    expect(await times()).toEqual(told)
    expect(startIn).toHaveBeenCalledTimes(1)
    closed()
    await vi.waitFor(async () => {
      expect(await times()).toEqual(told)
      expect(startIn).toHaveBeenCalledTimes(2)
    })
    closed()
  })

  it('a thread two folders have counts from its later change; one without a time tells none', async () => {
    const [a, b] = [tempRoot(), tempRoot()]
    const lists: Record<string, unknown[]> = { [a]: [{ id: 't', updatedAt: 10 }, { id: 'u', updatedAt: 40 }, { id: 'none' }], [b]: [{ id: 't', updatedAt: 30 }, { id: 'u', updatedAt: 20 }] }
    const startIn = (home: string): StartCodex => async () => ({ request: async () => ({ data: lists[home], nextCursor: null }) as never, onExit: () => undefined, close: async () => undefined })
    const { times } = reader({ [a]: '', [b]: '' }, { startIn })
    expect(await times()).toEqual([{ sessionId: 't', lastAt: new Date(30_000).toISOString() }, { sessionId: 'u', lastAt: new Date(40_000).toISOString() }, { sessionId: 'none' }])
  })
})
