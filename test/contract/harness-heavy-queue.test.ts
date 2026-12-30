// The queue of the heavy checks of one computer (worfy-polish ticket 550; harness/lib/heavy-queue.cjs, harness/bin/heavy)
// and what stands around it: the gate, the guard and the line about memory. The numbers of the computer are given by
// WORFY_MEMORY_GB and the folder of the queue is one of the test's own, so nothing here depends on the machine it runs on
// or on what else runs there. The checks are Node scripts that say they started and end when the test says so: no test
// waits for a length of time.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import fs, { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NODE } from '../harness-node'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

const HARNESS = join(import.meta.dirname, '..', '..', 'harness')
const HEAVY = join(HARNESS, 'bin', 'heavy')
const WAIT = { timeout: ms(10_000), interval: 25 }

const require = createRequire(import.meta.url)
interface Memory {
  total: number
  available: number
}
interface Place {
  refused?: string
  env: Record<string, string>
  release(): void
}
const { admits, labelOf, takePlace, GATE_WAIT_MS, HOLDS_MS, YOUNG_MS } = require(join(HARNESS, 'lib', 'heavy-queue.cjs')) as {
  admits(ages: number[], memory: Memory | null, total: number): boolean
  labelOf(words: string[]): string
  takePlace(ask: { label: string; key?: string; waitMs: number; say: (text: string) => void; env: NodeJS.ProcessEnv }): Promise<Place>
  GATE_WAIT_MS: { hook: number; agent: number; long: number }
  HOLDS_MS: number
  YOUNG_MS: number
}
const { availableOfVmStat, availableOfMeminfo, readMemory, GB } = require(join(HARNESS, 'lib', 'computer-memory.cjs')) as {
  availableOfVmStat(text: string): number | null
  availableOfMeminfo(text: string): number | null
  readMemory(env: NodeJS.ProcessEnv): Memory | null
  GB: number
}

let root: string
let queue: string
const started: ChildProcess[] = []

/**
 * A check: it writes its pid to <name>.started and ends with <code> once <name>.go is there. It ends as well when `owner`,
 * the process of the tests, or its folder is gone: a run of the tests that is stopped kills nothing it started.
 */
const checkScript = (owner: number): string => `const fs = require('fs'), path = require('path')
const [name, code] = process.argv.slice(2)
fs.writeFileSync(path.join(__dirname, name + '.tmp'), String(process.pid))
fs.renameSync(path.join(__dirname, name + '.tmp'), path.join(__dirname, name + '.started'))
setInterval(() => {
  if (fs.existsSync(path.join(__dirname, name + '.go'))) process.exit(Number(code))
  if (!fs.existsSync(__dirname)) process.exit(1)
  try { process.kill(${owner}, 0) } catch (e) { if (e.code === 'ESRCH') process.exit(1) }
}, 20)
`

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(realpathSync(tmpdir()), 'worfy-heavy-')))
  queue = join(root, 'queue')
  writeFileSync(join(root, 'check.cjs'), checkScript(process.pid))
})
afterEach(() => {
  for (const child of started.splice(0)) child.kill('SIGKILL')
  // The checks themselves, also one the test did not wait for: a killed holder leaves its check behind.
  for (const name of readdirSync(root).filter((each) => each.endsWith('.started'))) kill(pidOf(name))
  removeTestTree(root)
})

const pidOf = (file: string): number => Number(readFileSync(join(root, file), 'utf8'))

function kill(pid: number): void {
  try {
    process.kill(pid, 'SIGKILL')
  } catch {
    // It has ended.
  }
}

const env = (memory: string, more: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => {
  const all: NodeJS.ProcessEnv = { ...process.env, WORFY_HEAVY_DIR: queue, WORFY_MEMORY_GB: memory, WORFY_HEAVY_POLL_MS: '30' }
  // A place of the queue this very run of the tests holds is not one of the queue under test.
  delete all.WORFY_HEAVY_PLACE
  return { ...all, ...more }
}

interface Run {
  child: ChildProcess
  code: () => number | null | undefined
  err: () => string
}

/** Starts `heavy node check.cjs <name> <code>`. */
function check(name: string, memory: string, code = 0, args: string[] = []): Run {
  const child = spawn(NODE, [HEAVY, ...args, NODE, join(root, 'check.cjs'), name, String(code)], { cwd: root, env: env(memory), stdio: ['ignore', 'ignore', 'pipe'] })
  started.push(child)
  let exit: number | null | undefined
  let err = ''
  child.stderr!.setEncoding('utf8').on('data', (text: string) => (err += text))
  child.on('exit', (status) => (exit = status))
  return { child, code: () => exit, err: () => err }
}
const runs = (name: string): boolean => existsSync(join(root, `${name}.started`))
const go = (name: string): void => writeFileSync(join(root, `${name}.go`), '')
async function begun(name: string): Promise<number> {
  await vi.waitFor(() => expect(runs(name)).toBe(true), WAIT)
  return pidOf(`${name}.started`)
}
/** Whether process `pid` runs. */
function lives(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const files = (kind: 'h' | 'w'): string[] => readdirSync(queue).filter((name) => name.startsWith(`${kind}-`))

// Four young checks and no more: 48 GB are four places, and 16 GB beyond theirs would be needed for a fifth.
const FOUR = '48:20'

describe('who gets a place', () => {
  const of = (total: number, available: number): Memory => ({ total: total * GB, available: available * GB })
  const old = YOUNG_MS + 1

  it.each([
    ['nobody else runs, whatever the memory', [], of(48, 0), true],
    ['nobody else runs, the memory unknown', [], null, true],
    ['the memory is short', [old], of(48, 3), false],
    ['memory for one more beside a check that has taken its own', [old], of(48, 4), true],
    ['a young check has not taken its memory yet', [0], of(48, 4), false],
    ['the fifth of a computer with 48 GB, little of it free', [old, old, old, old], of(48, 15), false],
    ['the fifth of the same computer with much of it free', [old, old, old, old], of(48, 16), true],
    ['the second of a computer with 16 GB, a young one beside it', [0], of(16, 3), true],
    ['the second of the same computer, its memory short', [old], of(16, 2), false],
    ['the third of the same computer', [old, old], of(16, 7), false],
    ['the third of the same computer, much of it free', [old, old], of(16, 8), true],
    ['the second of a computer with 8 GB', [0], of(8, 2), true],
    ['the second of a computer with 24 GB: it has room for two, each with its need', [0], of(24, 7), false],
    ['places alone, the memory unknown', [0, 0, 0], null, true],
    ['no place left, the memory unknown', [0, 0, 0, 0], null, false],
  ])('%s', (_what, ages, memory, answer) => {
    expect(admits(ages, memory, memory?.total ?? 48 * GB)).toBe(answer)
  })

  it('names a check for the others without a path, an option or a secret', () => {
    expect(labelOf(['/opt/bin/pnpm', '--token=abc', 'lint', '--fix'])).toBe('pnpm lint')
    expect(labelOf(['node_modules\\.bin\\eslint.cmd', '/home/user/secret project/src'])).toBe('eslint.cmd')
    expect(labelOf(['tsc', 'SECRET'])).toBe('tsc')
    expect(labelOf(['npm', 'run', 'lint', 'SECRET'])).toBe('npm run lint')
    expect(labelOf(['npm', 'run', 'typecheck'])).toBe('npm run typecheck')
    expect(labelOf(['env', '-u', 'NAME', 'GH_TOKEN=SECRET', 'pnpm', '-r', 'test'])).toBe('pnpm test')
    expect(labelOf(['GH_TOKEN=SECRET', '/opt/bin/pnpm', '-C', '/home/user/SECRET', 'exec', 'eslint', 'SECRET'])).toBe('pnpm exec eslint')
    expect(labelOf(['pnpm', '--filter', 'SECRET', 'lint'])).toBe('pnpm lint')
    // An option not known here may have its value in the next word.
    expect(labelOf(['npx', '--a-new-option', 'SECRET', 'tsc'])).toBe('npx')
    expect(labelOf(['node', '-e', 'SECRET'])).toBe('node')
    expect(labelOf(['node', '/home/user/SECRET/scripts/check.mjs', 'SECRET'])).toBe('node check.mjs')
    expect(labelOf(['env', 'GH_TOKEN=SECRET'])).toBe('a check')
    expect(labelOf(['make', 'TOKEN=SECRET', 'test'])).toBe('make test')
    // `env` takes any name before the `=`, and so does make for `:=` and `+=`.
    expect(labelOf(['env', 'A-B=SECRET', 'pnpm', 'lint'])).toBe('pnpm lint')
    expect(labelOf(['env', 'A.B:=SECRET', 'npm', 'run', 'lint'])).toBe('npm run lint')
    expect(labelOf(['make', 'A:=SECRET', 'B+=SECRET', 'C?=SECRET', 'lint'])).toBe('make lint')
    expect(labelOf(['npm', '-w', 'SECRET', 'test'])).toBe('npm test')
    expect(labelOf(['pnpm', '-w', 'test'])).toBe('pnpm test')
  })

  it('a gate run by an agent waits less than a Bash call may take, the hook less than its own limit', () => {
    expect(GATE_WAIT_MS.agent).toBeLessThanOrEqual(9 * 60_000)
    expect(GATE_WAIT_MS.hook).toBe(5 * 60_000)
    expect(GATE_WAIT_MS.long).toBe(25 * 60_000)
  })
})

describe('the memory of the computer', () => {
  it('macOS: the free, the file-backed and the purgeable pages', () => {
    const text = 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:                 10.\nPages active:            1000.\nPages purgeable:              5.\nFile-backed pages:           20.\n'
    expect(availableOfVmStat(text)).toBe(35 * 16384)
    expect(availableOfVmStat('')).toBeNull()
  })
  it('Linux: MemAvailable, never MemFree', () => {
    expect(availableOfMeminfo('MemTotal: 100 kB\nMemFree: 1 kB\nMemAvailable:   60 kB\n')).toBe(60 * 1024)
    expect(availableOfMeminfo('MemFree: 1 kB\n')).toBeNull()
  })
  it('this computer answers with numbers that make sense', () => {
    const memory = readMemory({})
    expect(memory!.total).toBeGreaterThan(GB / 2)
    expect(memory!.available).toBeGreaterThan(0)
    expect(memory!.available).toBeLessThanOrEqual(memory!.total)
  })
})

// On a Mac 13 checks of stopped runs were found, a day old, their folders long gone (worfy-polish ticket 597).
describe('a check of these tests ends by itself', () => {
  it('when the process of the tests was killed, and with it the holder: no afterEach runs then', async () => {
    const owner = spawn(NODE, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
    started.push(owner)
    writeFileSync(join(root, 'check.cjs'), checkScript(owner.pid!))
    const run = check('a', FOUR)
    const pid = await begun('a')
    run.child.kill('SIGKILL')
    await vi.waitFor(() => expect(run.code()).toBeNull(), WAIT)
    // It outlives its holder, as a check does.
    expect(lives(pid)).toBe(true)
    owner.kill('SIGKILL')
    await vi.waitFor(() => expect(lives(pid)).toBe(false), WAIT)
  })

  // Windows removes no folder that is the current one of a process.
  it.skipIf(process.platform === 'win32')('when its folder is gone', async () => {
    const run = check('a', FOUR)
    const pid = await begun('a')
    run.child.kill('SIGKILL')
    removeTestTree(root)
    await vi.waitFor(() => expect(lives(pid)).toBe(false), WAIT).finally(() => {
      kill(pid)
      mkdirSync(root)
    })
  })
})

describe('heavy <command>', () => {
  it('lets four of five checks run, says what the fifth waits for, and starts it when one ends', async () => {
    const four = ['a', 'b', 'c', 'd'].map((name) => check(name, FOUR))
    for (const name of ['a', 'b', 'c', 'd']) await begun(name)
    const fifth = check('e', FOUR)
    await vi.waitFor(() => expect(fifth.err()).toMatch(/waiting for a place in the queue .* 20 GB of 48 GB free; running now: node\S* check\.cjs \(just started\), /), WAIT)
    expect(runs('e')).toBe(false)
    expect(files('h')).toHaveLength(4)
    go('a')
    await begun('e')
    await vi.waitFor(() => expect(four[0]!.code()).toBe(0), WAIT)
    expect(files('h')).toHaveLength(4)
  })

  it('keeps the place of a killed holder while its check still runs, and frees it when that ends', async () => {
    const first = check('a', '16:2')
    const pid = await begun('a')
    // The check runs a moment before its holder has noted it. On Windows the holder's child is the cmd.exe around it.
    const child = process.platform === 'win32' ? expect.any(Number) : pid
    await vi.waitFor(() => expect(JSON.parse(readFileSync(join(queue, files('h')[0]!), 'utf8'))).toMatchObject({ child }), WAIT)
    first.child.kill('SIGKILL')
    await vi.waitFor(() => expect(first.code()).toBeNull(), WAIT)
    // Windows ends that cmd.exe with the holder: there the check is found by its parent, which takes a PowerShell.
    const early = check('early', '16:2', 0, ['--wait', '0.5'])
    await vi.waitFor(() => expect(early.code()).toBe(75), { ...WAIT, timeout: ms(30_000) })
    expect(runs('early')).toBe(false)
    const second = check('b', '16:2')
    kill(pid)
    await begun('b')
    go('b')
    await vi.waitFor(() => expect(second.code()).toBe(0), WAIT)
    expect(files('h')).toEqual([])
  })

  // On Windows the noted child is the cmd.exe around the check, which ends with a killed holder while the check runs on:
  // the check is asked for by its parent. A program in the place of PowerShell stands for Windows here, and says what it was asked.
  it.skipIf(process.platform === 'win32')('Windows: keeps the place of a check whose holder and cmd.exe are gone, and asks for it once', async () => {
    const dead = spawnSync(NODE, ['-e', '']).pid
    const alive = spawn(NODE, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
    started.push(alive)
    const since = Date.now() - 5000
    const placeOf = (name: string): string => join(queue, `h-${String(since).padStart(15, '0')}-x-${dead}-${name}.json`)
    const place = placeOf('1')
    const line = (pid: number, created = since + 20, name = 'node.exe', parent = dead): string => `echo "${parent} ${pid} ${created} ${name}"`
    const asked = join(root, 'asked')
    const shell = join(root, 'windows', 'System32', 'WindowsPowerShell', 'v1.0')
    const answer = (text: string): void => {
      writeFileSync(join(shell, 'powershell.exe'), `#!/bin/sh\nprintf '%s\\n' "$*" >>"${asked}"\n${text}\n`)
      chmodSync(join(shell, 'powershell.exe'), 0o755)
    }
    mkdirSync(shell, { recursive: true })
    mkdirSync(queue)
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
    const windir = process.env.SystemRoot
    const ask = async () => {
      const answered = await takePlace({ label: 'b', waitMs: 0, say: () => undefined, env: env('16:2') })
      // This process lives on, so what it left in the queue would count as one that waits before the next.
      for (const name of files('w')) unlinkSync(join(queue, name))
      return answered
    }
    const hold = (at = place, child = dead): void => writeFileSync(at, JSON.stringify({ pid: dead, label: 'pnpm lint', child }))
    const calls = (): string[] => readFileSync(asked, 'utf8').trim().split('\n')
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' })
    process.env.SystemRoot = join(root, 'windows')
    try {
      // Two places in one question: the second one's cmd.exe left nothing behind. The console of a check is no check.
      const other = dead + 1_000_000
      hold()
      hold(placeOf('2'), other)
      answer([line(process.pid, since + 10, 'conhost.exe'), line(alive.pid!)].join('\n'))
      expect((await ask()).refused).toMatch(/running now: pnpm lint \([^)]*\)[;)]/)
      expect(files('h')).toHaveLength(1)
      expect((await ask()).refused).toMatch(/running now: pnpm lint/)
      expect(calls()).toHaveLength(1)
      expect(calls()[0]).toContain(`ParentProcessId=${dead} OR ParentProcessId=${other}`)
      // Another one that waits got the answer while this one's PowerShell failed: its answer stays.
      hold()
      answer(`printf '%s' '${JSON.stringify({ check: alive.pid, label: 'pnpm lint' })}' >"${place}"; exit 1`)
      expect((await ask()).refused).toMatch(/running now: pnpm lint/)
      expect(existsSync(place)).toBe(true)
      expect(calls()).toHaveLength(2)
      // The check has ended: nothing more is asked, and the place is free.
      alive.kill('SIGKILL')
      await vi.waitFor(() => expect(alive.signalCode).toBe('SIGKILL'), WAIT)
      const next = await ask()
      expect(next.refused).toBeUndefined()
      next.release()
      expect(calls()).toHaveLength(2)
      // No child is left, only one of an older process of that number or of another, only a console, or PowerShell fails: the place is free.
      for (const text of ['', line(dead), line(process.pid, since - 1), line(process.pid, since + 20, 'conhost.exe'), line(process.pid, since + 20, 'node.exe', other), `${line(process.pid)}; exit 1`]) {
        hold()
        answer(text)
        const free = await ask()
        expect(free.refused, text).toBeUndefined()
        free.release()
        expect(existsSync(place), text).toBe(false)
      }
    } finally {
      Object.defineProperty(process, 'platform', platform)
      if (windir === undefined) delete process.env.SystemRoot
      else process.env.SystemRoot = windir
    }
  })

  it('exits with the code of the check, and says nothing when it did not wait', async () => {
    const failing = check('a', FOUR, 3)
    await begun('a')
    go('a')
    await vi.waitFor(() => expect(failing.code()).toBe(3), WAIT)
    expect(failing.err()).toBe('')
    const missing = spawnSync(NODE, [HEAVY, 'worfy-no-such-program-550'], { cwd: root, env: env(FOUR), encoding: 'utf8' })
    // cmd.exe answers for a program it does not find.
    expect(missing.status).toBe(process.platform === 'win32' ? 1 : 127)
    expect(files('h')).toEqual([])
  })

  it.skipIf(process.platform === 'win32')('hands a signal to the check and gives its place back', async () => {
    const run = check('a', FOUR)
    await begun('a')
    run.child.kill('SIGTERM')
    await vi.waitFor(() => expect(run.code()).toBe(143), WAIT)
    expect(files('h')).toEqual([])
  })

  it('answers 75 without running the check when no place came free, and the next try goes on from there', async () => {
    check('a', '16:2')
    await begun('a')
    const early = check('b', '16:2', 0, ['--wait', '0'])
    await vi.waitFor(() => expect(early.code()).toBe(75), WAIT)
    expect(early.err()).toContain('The check did NOT run')
    expect(runs('b')).toBe(false)
    const [left] = files('w')
    const again = check('b', '16:2')
    // A file of the new process with the time of the old one.
    await vi.waitFor(() => expect(files('w').filter((name) => name !== left)).toEqual([expect.stringContaining(`w-${left!.split('-')[1]!}-`)]), WAIT)
    go('a')
    await begun('b')
    go('b')
    await vi.waitFor(() => expect(again.code()).toBe(0), WAIT)
  })

  it('of two that gave up with the same command each keeps its own turn: the first to come back takes the oldest alone', async () => {
    check('a', '16:2')
    await begun('a')
    const early = check('b', '16:2', 0, ['--wait', '0'])
    await vi.waitFor(() => expect(early.code()).toBe(75), WAIT)
    const parts = files('w')[0]!.split('-')
    const since = Number(parts[1])
    // Another agent of the same folder gave up on the same command, a little later.
    const other = `w-${String(since + 5).padStart(15, '0')}-${parts[2]!}-999999999-1.json`
    writeFileSync(join(queue, other), '')
    check('b', '16:2')
    const first = `w-${String(since).padStart(15, '0')}-`
    await vi.waitFor(() => expect(files('w').filter((name) => name.startsWith(first) && !name.endsWith(parts.slice(3).join('-')))).toHaveLength(1), WAIT)
    expect(files('w')).toContain(other)
    const third = check('b', '16:2', 0, ['--wait', '0'])
    await vi.waitFor(() => expect(third.code()).toBe(75), WAIT)
    expect(files('w')).not.toContain(other)
    expect(files('w').filter((name) => name.startsWith(other.slice(0, 18)))).toHaveLength(1)
  })

  it('two commands of one program do not take the turn of each other', async () => {
    check('a', '16:2')
    await begun('a')
    const early = check('b', '16:2', 0, ['--wait', '0'])
    await vi.waitFor(() => expect(early.code()).toBe(75), WAIT)
    const [left] = files('w')
    const another = check('c', '16:2', 0, ['--wait', '0'])
    await vi.waitFor(() => expect(another.code()).toBe(75), WAIT)
    expect(files('w')).toHaveLength(2)
    expect(files('w')).toContain(left)
  })

  it('lets nobody in before the oldest that waits, also with a place free', async () => {
    mkdirSync(queue)
    const oldest = join(queue, `w-${'1'.padStart(15, '0')}-x-${process.pid}-1.json`)
    writeFileSync(oldest, '')
    // It looks as a waiter does: the file is always a fresh one.
    const later = new Date(Date.now() + 60_000)
    utimesSync(oldest, later, later)
    const early = check('b', '48:40', 0, ['--wait', '0'])
    await vi.waitFor(() => expect(early.code()).toBe(75), WAIT)
    expect(early.err()).toContain('1 waits before this one')
    expect(runs('b')).toBe(false)
    removeTestTree(oldest)
    check('b', '48:40')
    await begun('b')
  })

  it('stays in the queue when a file goes between the list of the folder and its reading', async () => {
    const ask = { label: 'node', key: 'k', waitMs: 0, say: vi.fn(), env: env('16:2') }
    mkdirSync(queue)
    writeFileSync(join(queue, `h-${String(Date.now()).padStart(15, '0')}-x-${process.pid}-1.json`), JSON.stringify({ pid: process.pid, label: 'pnpm lint' }))
    expect(await takePlace(ask)).toHaveProperty('refused')
    const [left] = files('w')
    removeTestTree(join(queue, left!))
    const list = fs.readdirSync
    const ghost = left!.replace(`-${process.pid}-`, '-999999999-')
    const listed = vi.spyOn(fs, 'readdirSync').mockImplementation(((folder: string) => [...(list(folder) as unknown as string[]), ghost]) as never)
    try {
      expect(await takePlace(ask)).toHaveProperty('refused')
    } finally {
      listed.mockRestore()
    }
    expect(ask.say).not.toHaveBeenCalled()
  })

  it('many places of one process are given back by one listener of its end', async () => {
    const before = process.listenerCount('exit')
    const places: Place[] = []
    for (let at = 0; at < 12; at += 1) places.push(await takePlace({ label: 'gate lint', key: String(at), waitMs: 0, say: () => undefined, env: env('1000:900') }))
    expect(files('h')).toHaveLength(12)
    expect(process.listenerCount('exit')).toBeLessThanOrEqual(before + 1)
    for (const place of places) place.release()
    expect(files('h')).toEqual([])
  })

  it('a check started by one that has a place asks for no second one', async () => {
    const outer = spawn(NODE, [HEAVY, NODE, HEAVY, NODE, join(root, 'check.cjs'), 'inner', '0'], { cwd: root, env: env('16:1'), stdio: 'ignore' })
    started.push(outer)
    await begun('inner')
    expect(files('h')).toHaveLength(1)
  })

  it('a check over half an hour old keeps nobody out, and neither does a waiter that no longer looks', async () => {
    mkdirSync(queue)
    writeFileSync(join(queue, `h-${String(Date.now() - HOLDS_MS - 1).padStart(15, '0')}-x-${process.pid}-1.json`), JSON.stringify({ pid: process.pid, label: 'hangs' }))
    writeFileSync(join(queue, `w-${'1'.padStart(15, '0')}-x-999999999-1.json`), '')
    check('a', '16:1')
    await begun('a')
  })

  it('runs without the queue, and says so, where its folder cannot be made', () => {
    writeFileSync(queue, 'a file')
    const run = spawnSync(NODE, [HEAVY, NODE, '-e', 'process.exit(4)'], { cwd: root, env: env('16:1'), encoding: 'utf8' })
    expect(run.status).toBe(4)
    expect(run.stderr).toContain('cannot be used')
  })

  it('refuses a call without a command', () => {
    for (const args of [[], ['--wait'], ['--wait', 'x', 'tsc'], ['--nope', 'tsc']]) expect(spawnSync(NODE, [HEAVY, ...args], { env: env(FOUR) }).status).toBe(2)
  })
})

describe('around the queue', () => {
  const hook = (file: string, input: object, memory: string) =>
    spawnSync(NODE, [join(HARNESS, 'hooks', file)], { cwd: root, env: env(memory, { WORFY_GUARD_LOG: '' }), input: JSON.stringify(input), encoding: 'utf8' })
  const bash = (command: string, memory: string) => hook('guard.mjs', { tool_name: 'Bash', tool_input: { command }, cwd: root }, memory).stdout

  const reasonOf = (command: string): string => {
    const answer = bash(command, '48:3')
    expect(answer, command).toContain('"permissionDecision":"deny"')
    return (JSON.parse(answer) as { hookSpecificOutput: { permissionDecisionReason: string } }).hookSpecificOutput.permissionDecisionReason
  }
  /** The ready line in the words of the guard; null: it only says what to do. */
  const readyLine = (command: string): string | null => {
    const reason = reasonOf(command)
    const ready = /with a timeout of 600000:\n {2}([\s\S]*)\nIt waits for a place/u.exec(reason)?.[1] ?? null
    if (ready === null) expect(reason, command).toMatch(/leave the rest of the line as it is|<check> > <file> 2>&1; echo "EXIT=\$\?"/u)
    return ready
  }

  const heavy = `node "${HEAVY}" `
  /** Heavy checks, and the line to run instead: the line as it was written, bin/heavy before the check. */
  const HEAVY_CHECKS = [
      ['npx tsc --noEmit', `${heavy}npx tsc --noEmit`],
      ['pnpm -C web lint > out 2>&1; echo "EXIT=$?"', `${heavy}pnpm -C web lint > out 2>&1; echo "EXIT=$?"`],
      ['cd web && npm run typecheck', `cd web && ${heavy}npm run typecheck`],
      ['node_modules/.bin/eslint "src/a b" --fix', `${heavy}node_modules/.bin/eslint "src/a b" --fix`],
      ['NODE_OPTIONS=--max-old-space-size=8192 timeout 500 pnpm exec tsc -p .', `NODE_OPTIONS=--max-old-space-size=8192 timeout 500 ${heavy}pnpm exec tsc -p .`],
      // env takes any name before the `=`, a shell does not.
      ['env A-B=x tsc', `env A-B=x ${heavy}tsc`],
      ['env -u CI C=1 a.b=x pnpm lint', `env -u CI C=1 a.b=x ${heavy}pnpm lint`],
      ['"node_modules/.bin/tsc" --noEmit', `${heavy}"node_modules/.bin/tsc" --noEmit`],
      ['pnpm test', `${heavy}pnpm test`],
      ['npm t', `${heavy}npm t`],
      ['npx vitest run', `${heavy}npx vitest run`],
      ['npx -y vite build', `${heavy}npx -y vite build`],
      ['pnpm --filter web run build', `${heavy}pnpm --filter web run build`],
      ['yarn eslint .', `${heavy}yarn eslint .`],
      ['yarn workspace web build', `${heavy}yarn workspace web build`],
      ['npx vitest run --project node', `${heavy}npx vitest run --project node`],
      ['corepack pnpm lint', `${heavy}corepack pnpm lint`],
      ['corepack pnpm@9.1.0 lint', `${heavy}corepack pnpm@9.1.0 lint`],
      ['npx eslint@9 src', `${heavy}npx eslint@9 src`],
      ['yarn workspaces run lint', `${heavy}yarn workspaces run lint`],
      ['yarn workspaces foreach -A run build', `${heavy}yarn workspaces foreach -A run build`],
      ['npx vitest run --pool forks', `${heavy}npx vitest run --pool forks`],
      ['npx vitest --maxWorkers 4 -t "one name"', `${heavy}npx vitest --maxWorkers 4 -t "one name"`],
  ] as const

  it('the guard sends a heavy check into the queue only while the memory is short', () => {
    for (const [command, instead] of HEAVY_CHECKS) {
      expect(readyLine(command), command).toBe(instead)
      expect(bash(command, '48:12'), command).toBe('')
    }
    for (const command of [
      `node "${HEAVY.replaceAll('\\', '/')}" pnpm lint`,
      'pnpm test test/a.test.ts',
      'npx vitest run test/a.test.ts',
      'grep -rn eslint src',
      'pnpm install',
      'pnpm add check',
      'tsc --version',
      'command -v tsc',
      'command -V eslint',
      'pnpm --filter types install',
      'pnpm --filter check add zod',
      'npm uninstall check',
      'vite',
      'npx vite preview',
      'yarn workspace build add zod',
      'npx vitest run --project node test/a.test.ts',
      'npx vitest run --pool forks test/a.test.ts',
      'corepack pnpm@9 install',
      'yarn workspaces info',
      'yarn workspaces foreach -A install',
    ])
      expect(bash(command, '48:3'), command).toBe('')
  })

  // Every rule of the guard reads the line, not the one about the queue alone (worfy-polish ticket 585).
  it('the guard lets its own ready line through, whatever follows the check', () => {
    // Each line is two processes of the guard: every check before one pipe, and one check before every other end.
    const ends = ['', ' > out 2>&1; echo "EXIT=$?"; tail -n 40 out', ' | tee out | tail -1; echo "EXIT=$?"', ' && echo done | cat']
    for (const line of [...HEAVY_CHECKS.map(([command]) => `${command} 2>&1 | tail -1`), ...ends.map((after) => `pnpm lint${after}`)]) {
      const ready = readyLine(line)
      expect(ready, line).not.toBeNull()
      expect(bash(ready!, '48:3'), ready!).toBe('')
    }
    expect(readyLine('cd web && pnpm lint 2>&1 | tail -1')).toBe(`set -o pipefail; cd web && ${heavy}pnpm lint 2>&1 | tail -1`)
    expect(readyLine('set -o pipefail; pnpm lint | tail -1')).toBe(`set -o pipefail; ${heavy}pnpm lint | tail -1`)
  })

  it('where the guard gives no line for a check before a pipe, it proposes the check with its output in a file', () => {
    const file = `${heavy}<check> > <file> 2>&1; echo "EXIT=$?"`
    // The last one turns pipefail off itself: none before it helps.
    for (const piped of ['bash -c "pnpm lint | tail -1"', 'bash -c "if pnpm lint | grep -q error; then echo red; fi"', 'pnpm lint | grep -q error || echo clean', 'set +o pipefail; pnpm lint | tail -1']) {
      expect(readyLine(piped), piped).toBeNull()
      expect(reasonOf(piped), piped).toContain(file)
      expect(reasonOf(piped), piped).not.toContain('pipefail')
    }
    expect(reasonOf('bash -c "pnpm lint"')).not.toContain(file)
  })

  it('the options of vitest hold for vitest alone', () => {
    for (const command of ['pnpm -r --bail lint', 'pnpm -F vitest --bail lint', 'npx -p vitest vitest run --pool forks', 'pnpm exec vitest run --retry 2', 'yarn workspace web vitest --bail 1']) expect(reasonOf(command), command).toContain('takes its turn')
    for (const command of ['pnpm exec vitest run --retry 2 test/a.test.ts', 'npx vitest --bail 1 test/a.test.ts']) expect(bash(command, '48:3'), command).toBe('')
  })

  it.each([
    ['a here-document', "cat > note.txt <<'EOF'\npnpm lint\nEOF\npnpm lint"],
    ['a nested script', 'bash -c "cd web && pnpm lint"'],
    ['a nested script beside a check', 'pnpm lint && bash -c "pnpm test"'],
    ['a substitution', 'echo "$(pnpm lint)"'],
    ['a function of the line', 'pnpm() { npx eslint src; }; pnpm lint'],
    ['a long line', `pnpm lint; echo ${'x'.repeat(700)}`],
  ])('the guard gives no ready line for %s, only what to do', (_what, command) => {
    expect(readyLine(command)).toBeNull()
  })

  // The programs are stand-ins, first on the PATH: each writes down its name, folder, words and FLAG, and fails in a
  // folder that holds `red`; with FLAG=long one prints more than a pipe holds. Git Bash starts no such script through cmd.exe.
  const standIns = () => {
    const bin = join(root, 'bin')
    const log = join(root, 'log')
    for (const folder of [bin, join(root, 'web'), join(root, 'docs')]) mkdirSync(folder)
    writeFileSync(join(root, 'web', 'red'), '')
    const stand = `#!/bin/sh\nprintf '%s in %s: %s (%s)\\n' "$(basename "$0")" "$(basename "$(pwd)")" "$*" "$FLAG" >> '${log}'\necho "$1 said"\n[ "$FLAG" != long ] || { yes | head -200000; echo end; }\n[ ! -e red ]\n`
    for (const name of ['pnpm', 'npm', 'npx']) writeFileSync(join(bin, name), stand, { mode: 0o755 })
    writeFileSync(join(bin, 'node'), `#!/bin/sh\nexec '${NODE}' "$@"\n`, { mode: 0o755 })
    return (line: string, shell = 'bash') => {
      writeFileSync(log, '')
      const { status, stdout } = spawnSync(shell, [...(shell === 'zsh' ? ['-f'] : []), '-c', line], { cwd: root, env: env('48:40', { PATH: `${bin}:/usr/bin:/bin`, FLAG: '' }), encoding: 'utf8' })
      return { status, stdout, log: readFileSync(log, 'utf8') }
    }
  }
  /** The shells of this computer that an agent's call may run in: CI's Linux has no zsh. */
  const shells = () => ['bash', 'zsh'].filter((shell) => spawnSync(shell, ['-c', ':']).status === 0)

  it.skipIf(process.platform === 'win32')('the line of the guard does what the refused one would have done', () => {
    const run = standIns()
    // The line, its exit code, how many checks stand in it and how many run.
    for (const [line, status, places, checks] of [
      ['cd web && npm run lint', 1, 1, 1],
      ['pnpm lint && pnpm test', 0, 2, 2],
      ['cd web; pnpm lint || pnpm build', 1, 2, 2],
      ['for part in web docs; do (cd "$part" && pnpm lint); done', 0, 1, 2],
      ['if pnpm -C web lint; then echo green; else echo red; fi', 0, 1, 1],
      ['cd web && if ! pnpm lint; then echo red; fi', 0, 1, 1],
      ['{ pnpm lint; pnpm typecheck; } > out 2>&1; echo "EXIT=$?"; cat out', 0, 2, 2],
      ['printf "src/a.ts\\nsrc/b.ts\\n" | xargs npx eslint --fix', 0, 1, 1],
      ['FLAG=1 pnpm lint', 0, 1, 1],
      ['cd docs && env FLAG="2 3" nice -n 5 npx tsc -p "a b"', 0, 1, 1],
      ['pnpm lint \\\n  --fix # pnpm lint\npnpm test', 0, 2, 2],
    ] as const) {
      const ready = readyLine(line)
      expect(ready, line).not.toBeNull()
      expect(ready!.split(HEAVY).length - 1, line).toBe(places)
      const refused = run(line)
      expect(refused.status, line).toBe(status)
      expect(refused.log.split('\n').length - 1, line).toBe(checks)
      expect(run(ready!), line).toEqual(refused)
      expect(bash(ready!, '48:3'), line).not.toContain('takes its turn')
    }
  })

  // The lines are in the folder of a red check (web) and of a green one (docs).
  it.skipIf(process.platform === 'win32')('before a pipe the ready line keeps the code of the check, and prints what the refused one printed', () => {
    const run = standIns()
    // The line and its exit code after a red check, after a green one always 0; an `EXIT=` it prints was 0 of any check.
    for (const [piped, red] of [
      ['pnpm lint 2>&1 | tail -1', 1],
      ['pnpm lint 2>&1 | tail -1; echo after', 0],
      ['pnpm lint | tee out | tail -1; echo "EXIT=$?"', 0],
      ['cd . || exit 1; echo "it is said && if"; pnpm lint | cat', 1],
      ['(cd .; pnpm lint) | sort', 1],
      ['for part in . ../docs; do (cd "$part" && pnpm lint | tail -1); done', 0],
    ] as const)
      for (const folder of ['web', 'docs']) {
        const line = `cd ${folder} && ${piped}`
        const ready = readyLine(line)
        expect(ready, line).toContain('set -o pipefail; ')
        const code = folder === 'web' ? 1 : 0
        for (const shell of shells()) {
          const refused = run(line, shell)
          expect(run(ready!, shell), `${shell}: ${line}`).toEqual({ ...refused, stdout: refused.stdout.replace('EXIT=0', `EXIT=${code}`), status: code && red })
        }
      }
  })

  // With pipefail before them these lines print something else, some of them "clean" for a red check: the code of a pipe
  // decides what is run or printed next, or it is no word on the check.
  it.skipIf(process.platform === 'win32')('the guard gives no ready line that would print something else', () => {
    const run = standIns()
    writeFileSync(join(root, 'lib.sh'), 'grep b /dev/null | cat && echo shown\n')
    const without = (line: string) => {
      for (const shell of shells()) expect(run(`set -o pipefail; ${line}`, shell).stdout, `${shell}: ${line}`).not.toBe(run(line, shell).stdout)
      expect(readyLine(line), line).toBeNull()
    }
    // After a green check.
    for (const piped of [
      'pnpm lint | grep nothing | tail -1; echo "EXIT=$?"',
      // These read a file, not the pipe: the check may end by SIGPIPE.
      'pnpm lint | tail -1 ../lib.sh; echo "EXIT=$?"',
      'pnpm lint | cat ../lib.sh; echo "EXIT=$?"',
      'pnpm lint | grep -v said | cat; echo "EXIT=$?"',
      'FLAG=long pnpm lint | head -1; echo "EXIT=$?"',
      "eval 'grep b /dev/null | cat && echo shown'; pnpm lint | tail -1",
      '. ../lib.sh; pnpm lint | tail -1',
      'source ../lib.sh; pnpm lint | tail -1',
      'grep b /dev/null | cat; echo "other=$?"; pnpm lint | tail -1',
      '{ grep b /dev/null; } | cat; echo "other=$?"; pnpm lint | tail -1',
      '(pnpm lint; false) | cat; echo "other=$?"',
    ])
      without(`cd docs; ${piped}`)
    for (const piped of [
      "# don't stop\nif pnpm lint 2>&1 | grep -q said; then echo bad; else echo clean; fi",
      '# Let\'s see\npnpm lint 2>&1 | grep -q said || echo "no errors"',
      'cd . # it\'s here\npnpm lint | tail -1 && echo "after"',
      'echo $\'don\\\'t\'; pnpm lint | grep -q said || echo "no errors"',
      'echo "$(echo "it\'s")"; pnpm lint | grep -q said || echo "no errors"',
      'pnpm lint | grep -q said; echo "found=$?"',
      'pnpm lint | awk \'/said/ { f = 1 } END { exit !f }\'; echo "found=$?"',
      'for n in 1 2; do [ $? -eq 0 ] && echo ok; pnpm lint | tail -1; done',
      'pnpm lint | tail -1 && echo "after"',
      'pnpm lint | tail -1 || echo "red"',
      '(pnpm lint | tail -1) && echo "after"',
      'if pnpm lint | tail -1; then echo "clean"; else echo "red"; fi',
      'while pnpm lint | tail -1; do echo "again"; break; done',
      'if pnpm lint 2>&1 | grep -q said; then echo "lint has errors"; else echo "lint is clean"; fi',
      'pnpm lint 2>&1 | grep -q said || echo "no errors"',
      'pnpm lint 2>&1 | grep -q said && echo "errors found"',
      '(pnpm lint | grep -q said) && echo "errors found"',
      '! pnpm lint | grep -q said || echo "errors found"',
      'while pnpm lint | grep -q said; do echo "errors found"; break; done',
      'until pnpm lint | grep -q said; do echo "no errors"; break; done',
      'pnpm lint | grep -q said; case $? in 0) echo "errors found";; esac',
      'set -e; pnpm lint | grep said; echo after',
      'set -eu; pnpm lint | grep said; echo after',
      'set -o errexit; pnpm lint | grep said; echo after',
      "trap 'echo trapped' ERR; pnpm lint | grep said",
      'x=$(yes | head -1) && pnpm lint | tail -1',
      'x="$(yes | head -1)" && pnpm lint | tail -1',
      'x=`yes | head -1` && pnpm lint | tail -1',
    ])
      without(`cd web; ${piped}`)
    // zsh reads both the pipe and the file, bash the file alone.
    expect(readyLine('pnpm lint | tail -1 < lib.sh; echo "EXIT=$?"')).toBeNull()
    // The caller reads the code of these, and that of grep is no word on the check.
    for (const line of ['pnpm lint | grep -q error', 'pnpm lint | grep error']) expect(readyLine(line), line).toBeNull()
  })

  it('a line about memory goes with the prompt and the start of an agent while it is short, and never refuses', () => {
    for (const event of ['UserPromptSubmit', 'PreToolUse']) {
      const { status, stdout } = hook('memory-line.mjs', { hook_event_name: event, tool_name: 'Agent' }, '48:3')
      expect(status).toBe(0)
      const said = (JSON.parse(stdout) as { hookSpecificOutput: Record<string, string> }).hookSpecificOutput
      expect(Object.keys(said)).toEqual(['hookEventName', 'additionalContext'])
      expect(said.hookEventName).toBe(event)
      expect(said.additionalContext).toContain('3 GB of 48 GB free')
    }
    expect(hook('memory-line.mjs', { hook_event_name: 'UserPromptSubmit' }, '48:12')).toMatchObject({ status: 0, stdout: '' })
  })

  /** A repository of one package with `scripts`, all of them of the fast profile, and the gate in it. */
  const gateRepo = (scripts: Record<string, string>) => {
    const repo = join(root, 'repo')
    const home = join(root, 'home')
    mkdirSync(home)
    mkdirSync(repo)
    writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'demo', version: '1.0.0', scripts }))
    const git = (...args: string[]) => expect(spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo, env: env('16:1', { HOME: home, USERPROFILE: home }) }).status).toBe(0)
    git('init', '-q')
    git('add', '.')
    git('commit', '-q', '-m', 'init')
    const config = join(root, 'config.json')
    writeFileSync(config, JSON.stringify({ repos: [{ key: 'demo', match: realpathSync.native(repo).replaceAll('\\', '/'), pm: 'npm', root: { fast: Object.keys(scripts) }, workspace: { fast: [] } }] }))
    const gate = (more: NodeJS.ProcessEnv, input = '') =>
      spawnSync(NODE, [join(HARNESS, 'hooks', 'gate.mjs'), 'fast'], {
        cwd: repo,
        env: env('16:1', { HOME: home, USERPROFILE: home, HARNESS_HOME: join(root, 'hh'), CLAUDE_GATE_CONFIG: config, CLAUDE_GATE_STATE: join(root, 'state'), GATE_SCOPE: 'all', ...more }),
        input,
        encoding: 'utf8',
      })
    return { gate, repo }
  }

  // Its first script leaves a place that is taken, and runs for longer than the limit of the test: what the second one may
  // still wait tells whether that time counts.
  it.each([
    ['an agent', 0, {}, ''],
    ['wave-gate', 1, { GATE_LONG_WAIT: '1' }, ''],
    ['a hook', 1, {}, JSON.stringify({ hook_event_name: 'Stop' })],
  ])('the gate of %s has %i s left to wait after a script of a second', (_who, left, more, input) => {
    const { gate, repo } = gateRepo({ first: 'node first.cjs', second: 'node -e "0"' })
    const place = join(queue, `h-${String(Date.now()).padStart(15, '0')}-x-${process.pid}-1.json`)
    mkdirSync(queue)
    // Red too when the wish for the long wait reaches a script: a gate it starts itself would wait as long.
    writeFileSync(
      join(repo, 'first.cjs'),
      `require('fs').writeFileSync(${JSON.stringify(place)}, ${JSON.stringify(JSON.stringify({ pid: process.pid, label: 'pnpm lint' }))})\nsetTimeout(() => process.exit(process.env.GATE_LONG_WAIT ? 1 : 0), 1100)\n`,
    )
    const { stdout, stderr } = gate({ CLAUDE_GATE_PLACE_WAIT_MS: '1000', ...more }, input)
    const said = stdout + stderr
    expect(said).not.toContain('[gate] red')
    expect(said).toContain(`no place in the queue of heavy checks in ${left} s`)
  })

  it('a hook keeps its own limit with GATE_LONG_WAIT=1 in its environment too', () => {
    const { gate, repo } = gateRepo({ first: 'node first.cjs' })
    mkdirSync(queue)
    writeFileSync(join(queue, `h-${String(Date.now()).padStart(15, '0')}-x-${process.pid}-1.json`), JSON.stringify({ pid: process.pid, label: 'pnpm lint' }))
    writeFileSync(join(repo, 'first.cjs'), '')
    // Limits a test can wait for, one for each who starts a gate.
    const limits = join(root, 'limits.cjs')
    writeFileSync(limits, `Object.assign(require(${JSON.stringify(join(HARNESS, 'lib', 'heavy-queue.cjs'))}).GATE_WAIT_MS, { hook: 1000, agent: 2000, long: 3000 })\n`)
    const NODE_OPTIONS = `--require "${limits.replaceAll('\\', '/')}"`
    const seconds = (more: NodeJS.ProcessEnv, input = '') => {
      const { stdout, stderr } = gate({ NODE_OPTIONS, ...more }, input)
      return /no place in the queue of heavy checks in (\d) s/u.exec(stdout + stderr)?.[1]
    }
    const stop = JSON.stringify({ hook_event_name: 'Stop' })
    expect([seconds({}, stop), seconds({ GATE_LONG_WAIT: '1' }, stop), seconds({ GATE_LONG_WAIT: '1' })]).toEqual(['1', '1', '3'])
  })

  it('a script of the gate that finds no place is not verified, never red, and runs in one once it is free', () => {
    const { gate, repo } = gateRepo({ lint: 'node lint.cjs' })
    // Green only in a place: a check the script starts itself asks for no second one then.
    writeFileSync(join(repo, 'lint.cjs'), `const place = process.env.WORFY_HEAVY_PLACE\nprocess.exit(place && require('fs').existsSync(place) ? 0 : 1)\n`)
    mkdirSync(queue)
    const place = join(queue, `h-${String(Date.now()).padStart(15, '0')}-x-${process.pid}-1.json`)
    writeFileSync(place, JSON.stringify({ pid: process.pid, label: 'pnpm lint' }))
    const held = gate({ CLAUDE_GATE_PLACE_WAIT_MS: '1' })
    expect(held.status, held.stdout + held.stderr).toBe(0)
    expect(held.stderr).toContain('not verified')
    expect(held.stderr).toContain('no place in the queue of heavy checks')
    expect(held.stdout).not.toContain('[gate] green')
    removeTestTree(place)
    const free = gate({ CLAUDE_GATE_PLACE_WAIT_MS: '1' })
    expect(free.stdout, free.stderr).toContain('[gate] green (fast): demo/.:lint')
  })
})
