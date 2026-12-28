// Whether a process an earlier worfy started for an Update still runs (worfy-polish ticket 531), over real processes of
// this system, and by the start time a test gives.
import { spawn, type ChildProcess } from 'node:child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { elapsedMs, filetimeMs, startedNow, stillRuns } from '../../src/main/update/left-process'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

const WINDOWS = process.platform === 'win32'
const children: ChildProcess[] = []
const kill = (pid: number): void => {
  try {
    process.kill(pid, 'SIGKILL')
  } catch {
    // Gone already.
  }
}

afterEach(() => {
  for (const child of children.splice(0)) if (child.pid !== undefined) kill(WINDOWS ? child.pid : -child.pid)
})

/** A process with a group of its own, as a build step has; `script` for node. */
function start(script: string): number {
  const child = spawn(scriptNode(), ['-e', script], { detached: !WINDOWS, stdio: 'ignore', windowsHide: true })
  children.push(child)
  return child.pid as number
}
const FOR_EVER = 'setInterval(() => {}, 1000)'

describe('a process an earlier worfy started', () => {
  it('runs until it has ended', async () => {
    const left = startedNow(start(FOR_EVER))
    expect(await stillRuns(left)).toBe(true)
    kill(left.pid)
    await vi.waitFor(async () => expect(await stillRuns(left)).toBe(false), { timeout: ms(10_000), interval: 100 })
  })

  it('is not another program that got the pid later', async () => {
    const pid = start(FOR_EVER)
    expect(await stillRuns({ pid, at: '2026-01-01T00:00:00.000Z' })).toBe(false)
  })

  it.runIf(!WINDOWS)('runs while anything it started in its group does, though it has ended itself', async () => {
    const left = startedNow(start(`require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(FOR_EVER)}], { stdio: 'ignore' }).unref()`))
    const leader = children.at(-1) as ChildProcess
    await vi.waitFor(() => expect(leader.exitCode).toBe(0), { timeout: ms(10_000) })
    expect(await stillRuns(left)).toBe(true)
    // Written down before the system started: the number of the group belongs to others by now.
    const gone = (): Promise<'gone'> => Promise.resolve('gone')
    const hourAgo = { ...left, at: new Date(Date.now() - 3_600_000).toISOString() }
    expect(await stillRuns(hourAgo, process.platform, gone, () => 7_200)).toBe(true)
    expect(await stillRuns(hourAgo, process.platform, gone, () => 1_800)).toBe(false)
  })

  it('counts as running when the system does not say since when; on Windows one the system does not know is gone', async () => {
    const left = startedNow(start(FOR_EVER))
    expect(await stillRuns(left, process.platform, () => Promise.resolve(null))).toBe(true)
    expect(await stillRuns({ ...left, pid: process.pid }, 'win32', () => Promise.resolve('gone'))).toBe(false)
  })

  it('reads the start time of Windows', () => {
    expect(filetimeMs('116444736000000000')).toBe(0)
    expect(filetimeMs('133801632000000000')).toBe(Date.parse('2025-01-01T00:00:00.000Z'))
    expect(filetimeMs('?')).toBeNull()
  })

  it('reads the elapsed time of ps', () => {
    expect(elapsedMs('00:05\n')).toBe(5_000)
    expect(elapsedMs('  02:03:04')).toBe(((2 * 60 + 3) * 60 + 4) * 1000)
    expect(elapsedMs('1-02:03:04')).toBe((((24 + 2) * 60 + 3) * 60 + 4) * 1000)
    expect(elapsedMs('')).toBeNull()
  })
})
