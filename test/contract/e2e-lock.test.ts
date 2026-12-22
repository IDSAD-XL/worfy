// The e2e lock as a command (harness/lib/e2e-lock.cjs run): an implementer runs its e2e files under it
// (harness/skills/ship-ticket/implementer-e2e.md), the Orchestrator the gate full of one PR (`--pr`). A live holder keeps the lock, a dead or an old one loses it to
// exactly one waiter, a young folder without a holder is waited for, and the wait has a limit. Every test makes its own
// folder with its own lock; the command under the lock is a small script that notes when two of them run at once.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmdirSync, utimesSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

const CLI = join(process.cwd(), 'harness', 'lib', 'e2e-lock.cjs')
const POSIX = process.platform !== 'win32'
// A pid no system hands out: above the pid limit of Linux, macOS and Windows.
const NO_PID = 2147483644

const JOB = `
const fs = require('fs'), path = require('path')
const [dir, name, exit, go] = process.argv.slice(2)
const at = (f) => path.join(dir, f)
try { fs.mkdirSync(at('inside')) } catch { fs.writeFileSync(at('overlap'), name) }
fs.writeFileSync(at(name + '.started'), '')
const end = () => { try { fs.rmdirSync(at('inside')) } catch {} process.exit(Number(exit)) }
if (go) setInterval(() => { if (fs.existsSync(at(go)) || !fs.existsSync(dir)) end() }, 20) // no folder: the test is over
else setTimeout(end, 100)
`

interface World {
  dir: string
  lock: string
  job: string
}
interface Run {
  pid: number
  out: () => string
  done: Promise<{ status: number | null; out: string }>
  kill: (sig: NodeJS.Signals) => void
}

const roots: string[] = []
const running: Run[] = []

afterEach(async () => {
  // A job whose e2e-lock was killed holds the output pipe until its folder is gone, so the folders go before the wait.
  const left = running.splice(0)
  for (const run of left) run.kill('SIGKILL')
  for (const root of roots.splice(0)) removeTestTree(root)
  await Promise.all(left.map((run) => run.done))
})

function world(): World {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'e2e-lock-')))
  roots.push(dir)
  const job = join(dir, 'job.cjs')
  writeFileSync(job, JOB)
  return { dir, lock: join(dir, 'e2e.lock'), job }
}

function cli(args: string[], env: Record<string, string> = {}): Run {
  const child = spawn(scriptNode(), [CLI, ...args], {
    env: { ...process.env, WAVE_GATE_LOCK_POLL_S: '0.1', WAVE_GATE_PID_SYNC: '', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  let out = ''
  child.stdout.on('data', (b: Buffer) => (out += b.toString()))
  child.stderr.on('data', (b: Buffer) => (out += b.toString()))
  const done = new Promise<{ status: number | null; out: string }>((resolve) => child.on('close', (status) => resolve({ status, out })))
  const run = { pid: child.pid ?? -1, out: () => out, done, kill: (sig: NodeJS.Signals) => void child.kill(sig) }
  running.push(run)
  return run
}

/** `job` under the lock: it ends with `exit`, after 100 ms or once the file `go` is there. */
function job(w: World, name: string, { wait, exit = 0, go, env }: { wait?: number; exit?: number; go?: string; env?: Record<string, string> } = {}): Run {
  const limit = wait === undefined ? [] : ['--wait', String(wait)]
  return cli(['run', w.lock, ...limit, '--', 'node', w.job, w.dir, name, String(exit), ...(go ? [go] : [])], env)
}

const has = (w: World, file: string): boolean => existsSync(join(w.dir, file))
const touch = (w: World, file: string): void => writeFileSync(join(w.dir, file), '')
interface Holder {
  pid: number
  child?: number
  what: string
  prs?: number[]
}
const holderFile = (w: World): string => join(w.lock, 'holder.json')
const holderOf = (w: World): Holder => JSON.parse(readFileSync(holderFile(w), 'utf8')) as Holder
const holderPid = (w: World): number => holderOf(w).pid

/** A young lock whose holder's pid runs no more. */
function deadLock(w: World): void {
  mkdirSync(w.lock)
  writeFileSync(holderFile(w), JSON.stringify({ what: 'e2e', pid: NO_PID, host: hostname() }))
}

/** The empty lock folder an old holder left, last touched two hours ago. */
function oldEmptyLock(w: World): void {
  mkdirSync(w.lock)
  const at = new Date(Date.now() - 7_200_000)
  utimesSync(w.lock, at, at)
}

async function until(what: string, ok: () => boolean, limit = ms(10_000)): Promise<void> {
  for (const end = Date.now() + limit; !ok(); ) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 25))
  }
}

describe('e2e-lock run', () => {
  it('leaves a live holder its lock: the wait ends at its limit, the command does not run, exit 75', async () => {
    const w = world()
    const holder = job(w, 'holder', { go: 'go', exit: 7 })
    await until('the holder', () => has(w, 'holder.started'))
    const late = await job(w, 'late', { wait: 0.5 }).done
    expect(late.status).toBe(75)
    expect(late.out).toContain(`e2e: deferred to gate full: node ${w.job} ${w.dir} late 0 (the e2e lock ${w.lock} is still held after 0.5 s)`)
    expect(has(w, 'late.started')).toBe(false)
    expect(holderPid(w)).toBe(holder.pid)
    touch(w, 'go')
    expect((await holder.done).status).toBe(7)
    expect(existsSync(w.lock)).toBe(false)
  })

  it('takes the lock of a dead pid over at once, however young', async () => {
    const w = world()
    deadLock(w)
    const run = await job(w, 'next', { wait: 0 }).done
    expect(run.out).toContain(`is held by pid ${NO_PID}, which is not running — abandoned, removed`)
    expect(run.status).toBe(0)
    expect(existsSync(w.lock)).toBe(false)
  })

  // The runner is gone and its command goes on, as after a SIGKILL of the runner. Not killed here: on Windows node's
  // children end with node. Its holder.json names a pid that runs no more in place of the runner's own.
  it('keeps the lock of a killed runner while its command runs, and hands it over once the command has ended', async () => {
    const w = world()
    const runner = job(w, 'orphan', { go: 'go' })
    await until('the pid of the command in holder.json', () => {
      try {
        return holderOf(w).child !== undefined
      } catch {
        return false // not written yet, or half written
      }
    })
    await until('the command', () => has(w, 'orphan.started'))
    writeFileSync(holderFile(w), JSON.stringify({ ...holderOf(w), pid: NO_PID }))
    const late = await job(w, 'late', { wait: 0.5 }).done
    expect(late.status).toBe(75)
    expect(has(w, 'late.started')).toBe(false)
    expect(holderPid(w)).toBe(NO_PID)
    touch(w, 'go')
    await runner.done
    const next = await job(w, 'next', { wait: 0 }).done
    expect(next.out).toContain(`is held by pid ${NO_PID}, which is not running — abandoned, removed`)
    expect(next.status).toBe(0)
    expect(has(w, 'overlap')).toBe(false)
  })

  it('names the PR and gate-full in holder.json with --pr, and hands the exit code of the gate on', async () => {
    const w = world()
    const run = cli(['run', w.lock, '--pr', '5', '--', 'node', w.job, w.dir, 'gate', '2', 'go'])
    await until('the gate', () => has(w, 'gate.started'))
    expect(holderOf(w)).toMatchObject({ prs: [5], what: 'gate-full', pid: run.pid })
    touch(w, 'go')
    expect((await run.done).status).toBe(2)
    expect(existsSync(w.lock)).toBe(false)
  })

  it('says again and again that it waits', async () => {
    const w = world()
    mkdirSync(w.lock)
    const waiting = job(w, 'next', { env: { WAVE_GATE_LOCK_TELL_S: '0.2' } })
    await until('a third line', () => waiting.out().split('waiting for the e2e lock').length > 3)
    rmdirSync(w.lock)
    expect((await waiting.done).status).toBe(0)
  })

  it('takes an old empty folder over, and waits for a young one', async () => {
    const old = world()
    oldEmptyLock(old)
    const taken = await job(old, 'next', { wait: 0 }).done
    expect(taken.out).toContain('is older than 1800 s — abandoned, removed')
    expect(taken.status).toBe(0)
    expect(readdirSync(old.dir).filter((f) => f.startsWith('e2e.lock'))).toEqual([])

    const young = world()
    mkdirSync(young.lock)
    expect((await job(young, 'early', { wait: 0.3 }).done).status).toBe(75)
    expect(existsSync(young.lock)).toBe(true)
    const waiting = job(young, 'next')
    await until('the wait', () => waiting.out().includes('waiting for the e2e lock'))
    expect(has(young, 'next.started')).toBe(false)
    rmdirSync(young.lock)
    expect((await waiting.done).status).toBe(0)
    expect(has(young, 'next.started')).toBe(true)
  })

  it('an old folder that cannot be removed ends the wait at its limit all the same', async () => {
    const w = world()
    oldEmptyLock(w)
    touch(w, join('e2e.lock', 'foreign'))
    const at = new Date(Date.now() - 7_200_000)
    utimesSync(w.lock, at, at)
    const run = await job(w, 'next', { wait: 0 }).done
    expect(run.out).toContain('could not be removed')
    expect(run.status).toBe(75)
    expect(has(w, 'next.started')).toBe(false)
  })

  it.each([
    ['an old folder', 'old', oldEmptyLock],
    ['the lock of a dead pid', 'dead', deadLock],
  ])('a waiter that saw %s does not remove the lock another has just taken in its place', async (_, point, leave) => {
    const w = world()
    leave(w)
    touch(w, `hold-${point}`)
    const slow = job(w, 'slow', { env: { WAVE_GATE_PID_SYNC: w.dir } })
    await until('the slow waiter at its stop point', () => has(w, `${point}-${slow.pid}`))
    const quick = job(w, 'quick', { go: 'go' })
    await until('the quick waiter', () => has(w, 'quick.started'))
    touch(w, `resume-${point}`)
    await until('the slow waiter waiting', () => slow.out().includes('waiting for the e2e lock') || has(w, 'slow.started'))
    expect(has(w, 'slow.started')).toBe(false)
    expect(holderPid(w)).toBe(quick.pid)
    touch(w, 'go')
    expect((await quick.done).status).toBe(0)
    expect((await slow.done).status).toBe(0)
    expect(has(w, 'overlap')).toBe(false)
  })

  it('of two waiters at once on an old empty folder one takes it over, and they run one after the other', async () => {
    const w = world()
    oldEmptyLock(w)
    touch(w, 'hold-old')
    const env = { WAVE_GATE_PID_SYNC: w.dir }
    const runs = [job(w, 'one', { env }), job(w, 'two', { env })]
    await until('both at the stop point', () => runs.every((r) => has(w, `old-${r.pid}`)))
    touch(w, 'resume-old')
    const ended = await Promise.all(runs.map((r) => r.done))
    expect(ended.map((r) => r.status)).toEqual([0, 0])
    expect(ended.filter((r) => r.out.includes('abandoned, removed'))).toHaveLength(1)
    expect(has(w, 'overlap')).toBe(false)
    expect(readdirSync(w.dir).filter((f) => f.startsWith('e2e.lock'))).toEqual([])
  })

  it('hands the command its arguments whole', async () => {
    const w = world()
    const args = join(w.dir, 'args.cjs')
    writeFileSync(args, 'console.log(JSON.stringify(process.argv.slice(2)))')
    const words = ['test/e2e/a.spec.ts', 'two words', 'a&b|c', '(d) ^e', 'say "hi"', '']
    const run = await cli(['run', w.lock, '--', 'node', args, ...words]).done
    expect(run.out.trim()).toBe(JSON.stringify(words))
    expect(run.status).toBe(0)
  })

  it('refuses a call it cannot read, and frees the lock when the command does not start', async () => {
    const w = world()
    for (const args of [[], ['run', w.lock], ['run', w.lock, '--'], ['run', w.lock, '--wait', 'x', '--', 'node'], ['run', w.lock, '--wait', '--', 'node'], ['run', w.lock, '--pr', '0', '--', 'node'], ['run', w.lock, '--pr', 'x', '--', 'node'], ['run', w.lock, '--what', '5', '--', 'node'], ['take', w.lock, '--', 'node']]) {
      const run = await cli(args).done
      expect([args, run.status]).toEqual([args, 2])
      expect(run.out).toContain('usage: node e2e-lock.cjs run')
    }
    const missing = await cli(['run', w.lock, '--', 'no-such-command-of-the-e2e-lock-test']).done
    expect(missing.status).toBe(POSIX ? 127 : 1)
    expect(existsSync(w.lock)).toBe(false)
  })

  it.skipIf(!POSIX)('on SIGTERM ends the command and frees the lock', async () => {
    const w = world()
    const run = job(w, 'long', { go: 'never' })
    await until('the command', () => has(w, 'long.started'))
    run.kill('SIGTERM')
    expect((await run.done).status).toBe(143)
    expect(existsSync(w.lock)).toBe(false)
  })
})
