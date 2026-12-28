// The queue of the heavy checks of one computer (worfy-polish ticket 550; harness/lib/heavy-queue.cjs, harness/bin/heavy)
// and what stands around it: the gate, the guard and the line about memory. The numbers of the computer are given by
// WORFY_MEMORY_GB and the folder of the queue is one of the test's own, so nothing here depends on the machine it runs on
// or on what else runs there. The checks are Node scripts that say they started and end when the test says so: no test
// waits for a length of time.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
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
const { admits, labelOf, HOLDS_MS, YOUNG_MS } = require(join(HARNESS, 'lib', 'heavy-queue.cjs')) as {
  admits(ages: number[], memory: Memory | null, total: number): boolean
  labelOf(words: string[]): string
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
/** The pids of the checks themselves: a killed holder may leave one behind. */
const checks: number[] = []

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(realpathSync(tmpdir()), 'worfy-heavy-')))
  queue = join(root, 'queue')
  writeFileSync(
    join(root, 'check.cjs'),
    `const fs = require('fs'), path = require('path')
const [name, code] = process.argv.slice(2)
fs.writeFileSync(path.join(__dirname, name + '.tmp'), String(process.pid))
fs.renameSync(path.join(__dirname, name + '.tmp'), path.join(__dirname, name + '.started'))
setInterval(() => { if (fs.existsSync(path.join(__dirname, name + '.go'))) process.exit(Number(code)) }, 20)
`,
  )
})
afterEach(() => {
  for (const child of started.splice(0)) child.kill('SIGKILL')
  for (const pid of checks.splice(0)) kill(pid)
  removeTestTree(root)
})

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
  const pid = Number(readFileSync(join(root, `${name}.started`), 'utf8'))
  checks.push(pid)
  return pid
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
    ['the second of a computer with 16 GB', [old], of(16, 7), false],
    ['the second of the same computer, much of it free', [old], of(16, 8), true],
    ['places alone, the memory unknown', [0, 0, 0], null, true],
    ['no place left, the memory unknown', [0, 0, 0, 0], null, false],
  ])('%s', (_what, ages, memory, answer) => {
    expect(admits(ages, memory, memory?.total ?? 48 * GB)).toBe(answer)
  })

  it('names a check for the others without a path, an option or a secret', () => {
    expect(labelOf(['/opt/bin/pnpm', '--token=abc', 'lint', '--fix'])).toBe('pnpm lint')
    expect(labelOf(['node_modules\\.bin\\eslint.cmd', '/home/user/secret project/src'])).toBe('eslint.cmd src')
    expect(labelOf(['tsc'])).toBe('tsc')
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
    expect(four[0]!.code()).toBe(0)
    expect(files('h')).toHaveLength(4)
  })

  it('keeps the place of a killed holder while its check still runs, and frees it when that ends', async () => {
    const first = check('a', '16:5')
    const pid = await begun('a')
    // The check runs a moment before its holder has noted it.
    await vi.waitFor(() => expect(JSON.parse(readFileSync(join(queue, files('h')[0]!), 'utf8'))).toMatchObject({ child: pid }), WAIT)
    first.child.kill('SIGKILL')
    await vi.waitFor(() => expect(first.code()).toBeNull(), WAIT)
    if (process.platform !== 'win32') {
      // Windows ends the check with its holder.
      const early = check('early', '16:5', 0, ['--wait', '0.5'])
      await vi.waitFor(() => expect(early.code()).toBe(75), WAIT)
      expect(runs('early')).toBe(false)
    }
    const second = check('b', '16:5')
    kill(pid)
    await begun('b')
    go('b')
    await vi.waitFor(() => expect(second.code()).toBe(0), WAIT)
    expect(files('h')).toEqual([])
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
    check('a', '16:5')
    await begun('a')
    const early = check('b', '16:5', 0, ['--wait', '0'])
    await vi.waitFor(() => expect(early.code()).toBe(75), WAIT)
    expect(early.err()).toContain('The check did NOT run')
    expect(runs('b')).toBe(false)
    const [left] = files('w')
    const again = check('b', '16:5')
    // A file of the new process with the time of the old one.
    await vi.waitFor(() => expect(files('w').filter((name) => name !== left)).toEqual([expect.stringContaining(`w-${left!.split('-')[1]!}-`)]), WAIT)
    go('a')
    await begun('b')
    go('b')
    await vi.waitFor(() => expect(again.code()).toBe(0), WAIT)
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

  it('the guard sends a heavy check into the queue only while the memory is short', () => {
    for (const command of ['npx tsc --noEmit', 'pnpm -C web lint > out 2>&1', 'npm run typecheck', 'node_modules/.bin/eslint src', 'pnpm test']) {
      const answer = bash(command, '48:3')
      expect(answer, command).toContain('"permissionDecision":"deny"')
      expect(answer, command).toContain('heavy')
      expect(bash(command, '48:12'), command).toBe('')
    }
    for (const command of [`node "${HEAVY.replaceAll('\\', '/')}" pnpm lint`, 'pnpm test test/a.test.ts', 'grep -rn eslint src', 'pnpm install', 'pnpm add check', 'tsc --version'])
      expect(bash(command, '48:3'), command).toBe('')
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

  it('a script of the gate that finds no place is not verified, never red, and runs once there is one', () => {
    const repo = join(root, 'repo')
    mkdirSync(join(root, 'home'))
    mkdirSync(repo)
    writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'demo', version: '1.0.0', scripts: { lint: 'node -e "0"' } }))
    const home = join(root, 'home')
    const git = (...args: string[]) => expect(spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo, env: env('16:1', { HOME: home, USERPROFILE: home }) }).status).toBe(0)
    git('init', '-q')
    git('add', '.')
    git('commit', '-q', '-m', 'init')
    const config = join(root, 'config.json')
    writeFileSync(config, JSON.stringify({ repos: [{ key: 'demo', match: realpathSync.native(repo).replaceAll('\\', '/'), pm: 'npm', root: { fast: ['lint'] }, workspace: { fast: [] } }] }))
    const gate = () =>
      spawnSync(NODE, [join(HARNESS, 'hooks', 'gate.mjs'), 'fast'], {
        cwd: repo,
        env: env('16:1', { HOME: home, USERPROFILE: home, HARNESS_HOME: join(root, 'hh'), CLAUDE_GATE_CONFIG: config, CLAUDE_GATE_STATE: join(root, 'state'), CLAUDE_GATE_PLACE_WAIT_MS: '1', GATE_SCOPE: 'all' }),
        input: '',
        encoding: 'utf8',
      })
    mkdirSync(queue)
    const place = join(queue, `h-${String(Date.now()).padStart(15, '0')}-x-${process.pid}-1.json`)
    writeFileSync(place, JSON.stringify({ pid: process.pid, label: 'pnpm lint' }))
    const held = gate()
    expect(held.status, held.stdout + held.stderr).toBe(0)
    expect(held.stderr).toContain('not verified')
    expect(held.stderr).toContain('no place in the queue of heavy checks')
    expect(held.stdout).not.toContain('[gate] green')
    removeTestTree(place)
    const free = gate()
    expect(free.stdout, free.stderr).toContain('[gate] green (fast): demo/.:lint')
  })
})
