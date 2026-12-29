// A disk pulled out from under the Projects on it (worfy-polish ticket 590). On a Mac libuv aborts the whole process
// when the volume of a file it watches by itself (kqueue) goes; a watch of a folder (FSEvents) lives through it. So the
// real hub runs here in a process of its own (unplugged-disk-hub.ts) over two Projects on a disk image, one read from its
// folder and one from its main branch, and the image is detached by force, as an unplugged disk is.
//
// The image is this test's own, in its temporary folder, and is detached by the path it was mounted at. A Mac that makes
// no disk image fails the test: nothing else holds worfy to this.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'
import { bundleIndexWorker } from './index-worker-bundle'

const HDIUTIL = '/usr/bin/hdiutil'
const HARNESS = join(import.meta.dirname, '..', '..', 'harness')
const HUB = join(import.meta.dirname, 'unplugged-disk-hub.ts')
const WAIT = { timeout: ms(20_000), interval: 25 }

interface Said {
  root: string
  error: string | null
  states: string[]
}

let dir: string
let disk: string
let env: NodeJS.ProcessEnv
let mounted = false
let hub: ChildProcess | null = null

const hdiutil = (...args: string[]): void => void execFileSync(HDIUTIL, args, { stdio: ['ignore', 'ignore', 'pipe'], timeout: ms(20_000) })
const plugIn = (): void => {
  // Before the call: one that ran out of time may have mounted it.
  mounted = true
  hdiutil('attach', '-nobrowse', '-mountpoint', disk, join(dir, 'disk.dmg'))
}
const unplug = (): void => {
  hdiutil('detach', '-force', disk)
  mounted = false
}

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-unplugged-')))
  disk = join(dir, 'disk')
  mkdirSync(disk)
  mkdirSync(join(dir, 'home'))
  writeFileSync(join(dir, 'gitconfig'), '[user]\n\tname = t\n\temail = t@example.com\n[init]\n\tdefaultBranch = main\n[maintenance]\n\tauto = false\n[gc]\n\tauto = 0\n')
  const own = /^(?:GIT_|WORFY_|CLAUDE_|HARNESS_HOME$|EVAL_HARNESS_HOME$)/iu
  env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !own.test(name))),
    HOME: join(dir, 'home'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: join(dir, 'gitconfig'),
    WORFY_HARNESS_HOME: join(dir, 'claude-home', 'worfy-harness'),
  }
})

afterEach(() => {
  hub?.kill('SIGKILL')
  hub = null
  try {
    if (mounted) unplug()
  } catch {
    // Nothing was mounted, or it does not go: the test has said what was wrong, if anything was.
  }
  mounted = false
  removeTestTree(dir)
})

const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', env })

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

const ticket = (num: number, status: string): string => [`# 0${num} — Ticket`, '', 'Type: task', `Status: ${status}`, 'Blocked by: —', ''].join('\n')
const file = (root: string, num: number): string => join(root, '.scratch', 'demo', 'issues', `0${num}-ticket.md`)

describe('a disk with Projects is unplugged while worfy runs', () => {
  it('worfy goes on, names the folders that are gone, and follows both Projects again once the disk is back', async (context) => {
    context.skip(process.platform !== 'darwin', 'the abort is of the file watches of a Mac')
    hdiutil('create', '-size', '60m', '-fs', 'ExFAT', '-volname', 'WORFY590', join(dir, 'disk.dmg'))
    plugIn()

    const plain = join(disk, 'plain')
    const repo = join(disk, 'repo')
    const harness = join(dir, 'claude-home', 'worfy-harness')
    for (const part of ['.claude-plugin', 'bin', 'hooks', 'lib', 'profiles']) {
      cpSync(join(HARNESS, part), join(harness, 'plugin', part), { recursive: true, filter: (from) => !/[\\/]tests$/u.test(from) })
    }
    write(join(harness, 'gate', 'config.json'), JSON.stringify({ repos: [plain, repo].map((match) => ({ key: basename(match), match, profile: 'demo' })) }))
    write(join(harness, 'projects', 'demo', 'profile.json'), JSON.stringify({ schema: 2, name: 'demo', mode: 'full', workflow: { finish: 'pr-green-ci' } }))
    // Read from its folder: outside git. Its second Ticket is a link to a file, which has a watch of its own.
    write(file(plain, 1), ticket(1, 'open'))
    write(join(disk, 'elsewhere', 'second.md'), ticket(2, 'open'))
    symlinkSync(join(disk, 'elsewhere', 'second.md'), file(plain, 2))
    // Read from its main branch: the refs move, and a worktree has its HEAD there.
    mkdirSync(repo)
    git(repo, 'init', '-q')
    const land = (status: string): void => {
      write(file(repo, 1), ticket(1, status))
      git(repo, 'add', '-A')
      git(repo, 'commit', '-qm', status)
    }
    land('open')
    git(repo, 'pack-refs', '--all')
    git(repo, 'worktree', 'add', '-q', '-b', 'side', join(disk, 'side'))

    const said: Said[] = []
    const last = (root: string): Said | undefined => said.findLast((each) => each.root === root)
    const { file: script } = await bundleIndexWorker(dir, HUB)
    const child = spawn(process.execPath, [script, join(dir, 'claude-home'), plain, repo], { env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['pipe', 'pipe', 'pipe'] })
    hub = child
    let errors = ''
    let rest = ''
    child.stderr.on('data', (chunk: Buffer) => (errors += chunk.toString()))
    child.stdout.on('data', (chunk: Buffer) => {
      const lines = (rest + chunk.toString()).split('\n')
      rest = lines.pop()!
      for (const line of lines) said.push(JSON.parse(line) as Said)
    })
    const ended = new Promise<string>((done) => child.once('exit', (code, signal) => done(signal ?? `exit ${code}`)))
    let end: string | null = null
    void ended.then((how) => (end = how))
    /** Waits until `root` was last said so; a hub that ended fails at once, with how. */
    const shows = async (root: string, want: Omit<Said, 'root'>): Promise<void> => {
      await vi.waitFor(() => {
        if (end === null) expect(last(root)).toEqual({ root, ...want })
      }, WAIT)
      expect(end, errors).toBeNull()
    }
    const gone = (root: string): Omit<Said, 'root'> => ({ error: `Project folder not found: ${root}`, states: [] })

    await shows(plain, { error: null, states: ['1 open', '2 open'] })
    await shows(repo, { error: null, states: ['1 open'] })

    unplug()
    await shows(plain, gone(plain))
    await shows(repo, gone(repo))

    plugIn()
    await shows(plain, { error: null, states: ['1 open', '2 open'] })
    await shows(repo, { error: null, states: ['1 open'] })
    write(file(plain, 1), ticket(1, 'done 2026-12-02'))
    await shows(plain, { error: null, states: ['1 done', '2 open'] })
    write(join(disk, 'elsewhere', 'second.md'), ticket(2, 'done 2026-12-02'))
    await shows(plain, { error: null, states: ['1 done', '2 done'] })
    land('done 2026-12-02')
    await shows(repo, { error: null, states: ['1 done'] })

    child.stdin.end()
    expect(await ended, errors).toBe('exit 0')
  }, ms(60_000))
})
