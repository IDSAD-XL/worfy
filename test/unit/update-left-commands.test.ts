// The commands of worfy's own copy a worfy that fell over left at work (worfy-polish ticket 604): the next worfy stops one
// only when it has both the pid and the time of the start that were written down. Over real processes of this system.
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { followCopyCommands } from '../../src/main/update/left-commands'
import type { StartedProcess } from '../../src/main/update/left-process'
import { changeUpdateState, readUpdateState } from '../../src/main/update/state'
import { endOnExit, noteCopyCommands } from '../../src/main/workflow/profile'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

let root: string
let file: string
const children: ChildProcess[] = []

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-left-commands-')))
  file = join(root, 'state.json')
})
afterEach(async () => {
  noteCopyCommands(null)
  await Promise.all(children.splice(0).map((child) => (running(child) ? new Promise((resolve) => child.once('exit', resolve).kill('SIGKILL')) : null)))
  removeTestTree(root)
})

const running = (child: ChildProcess): boolean => child.exitCode === null && child.signalCode === null
/** A command that never answers; `stubborn`: nor does it listen to SIGTERM. It is there once it has said so. */
async function command(stubborn = false): Promise<ChildProcess> {
  const child = spawn(scriptNode(), ['-e', `${stubborn ? "process.on('SIGTERM', () => {}); " : ''}setInterval(() => {}, 1000); console.log('there')`], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
  children.push(child)
  const release = endOnExit(child, { ofCopy: true })
  child.once('exit', release)
  await new Promise((resolve) => child.stdout?.once('data', resolve))
  return child
}
const written = (): StartedProcess[] | undefined => readUpdateState(file).commands
const left = (...commands: StartedProcess[]): void => void changeUpdateState((state) => ({ ...state, commands }), file)
const pidOf = (child: ChildProcess): number => child.pid as number

describe('the commands of the copy', () => {
  it('are written down while they run, beside what Update keeps there', async () => {
    changeUpdateState((state) => ({ ...state, build: { phase: 'ready', sha: 'abcdef0' } }), file)
    await followCopyCommands(file)
    const [one, two] = [await command(), await command()]
    expect(written()?.map(({ pid }) => pid)).toEqual([pidOf(one), pidOf(two)])
    one.kill('SIGKILL')
    await vi.waitFor(() => expect(written()?.map(({ pid }) => pid)).toEqual([pidOf(two)]), { timeout: ms(10_000) })
    two.kill('SIGKILL')
    await vi.waitFor(() => expect(written()).toBeUndefined(), { timeout: ms(10_000) })
    expect(readUpdateState(file).build).toMatchObject({ phase: 'ready', sha: 'abcdef0' })
  })

  it.each([['', false], [' and does not listen to SIGTERM', true]])('that an earlier worfy left at work is stopped%s, and no command of this one', async (_name, stubborn) => {
    await followCopyCommands(file)
    const earlier = await command(stubborn)
    // The next worfy: what the earlier one wrote is all it knows.
    const stopped = followCopyCommands(file, { waitMs: stubborn ? 300 : ms(10_000) })
    const own = await command()
    await stopped
    await vi.waitFor(() => expect(running(earlier)).toBe(false), { timeout: ms(10_000) })
    expect(running(own)).toBe(true)
    expect(written()?.map(({ pid }) => pid)).toEqual([pidOf(own)])
  })

  it('a process that started at another time has only got the pid: it is left alone and forgotten', async () => {
    const other = await command()
    for (const at of [Date.now() - 3_600_000, Date.now() + 3_600_000]) {
      left({ pid: pidOf(other), at: new Date(at).toISOString() })
      await followCopyCommands(file)
      expect(running(other)).toBe(true)
      expect(written()).toBeUndefined()
    }
  })

  it('one the system says no start of is left alone, and stays written down for the next start', async () => {
    const other = await command()
    const one = { pid: pidOf(other), at: new Date().toISOString() }
    left(one)
    await followCopyCommands(file, { start: () => Promise.resolve(null) })
    expect(running(other)).toBe(true)
    expect(written()).toEqual([one])
  })

  it('a state that cannot be written does not end a command', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    // A folder in the place of the file.
    await followCopyCommands(root)
    const child = await command()
    expect(running(child)).toBe(true)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('[update]'), expect.anything())
    warn.mockRestore()
  })
})
