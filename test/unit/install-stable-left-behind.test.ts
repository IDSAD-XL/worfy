// A command worfy ran from its own copy and left behind when it quit (worfy-polish ticket 575): its time limit was
// worfy's, so one that hangs would run for ever, and the helper of an Update (scripts/install-stable.mjs) refused after
// 120 s. Now the helper ends it: which processes those are, when, by which signal, and which are never touched. The
// lists of processes are given for macOS and Windows; the last case ends a real process, found by the real list.
//
// Every path lies in the temporary folder of the test (useStandInBuild), and the home of the script too. The real case
// starts node under a name inside the stand-in copy, and ends only the pids it started.
import { execFileSync, spawn } from 'node:child_process'
import { copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'
import { build, dir, local, REPO, targetIn, useStandInBuild, WINDOWS } from './install-stable-harness'

type Commands = Map<number, string>
interface Left {
  pid: number
  line: string
  tree: boolean
}
interface Ending {
  hard: boolean
  tree: boolean
}
interface Options {
  env: Record<string, string | undefined>
  repo: string
  home: string
  removeFolder: (path: string) => void
  listing?: (platform: string) => string
  alive?: (pid: number) => boolean
  now: () => number
  sleep: (ms: number) => void
  start: (command: string, args: string[]) => void
  end?: (platform: string, pid: number, how: Ending) => void
}
const { installStable, previousPaths, commandsOf, leftBehind, processListing, readableListing, LEFT_GRACE_MS, LEFT_KILL_MS, WAIT_LIMIT_MS } = (await import(pathToFileURL(join(REPO, 'scripts', 'install-stable.mjs')).href)) as {
  installStable: (argv: string[], options: Options) => string
  previousPaths: (platform: string, target: string) => { copy: string; metadata: string }
  commandsOf: (platform: string, targets: string[], listing: string, worfy: number) => Commands
  leftBehind: (platform: string, targets: string[], listing: string, commands: Commands) => Left[]
  processListing: (platform: string) => string
  readableListing: (listing: string, pid?: number) => string
  LEFT_GRACE_MS: number
  LEFT_KILL_MS: number
  WAIT_LIMIT_MS: number
}

/** A process: its pid, its parent, the second of the hour it started at, its program and its arguments. */
type Row = [pid: number, ppid: number, second: number, program: string, args?: string]
const two = (value: number): string => String(value).padStart(2, '0')
/** `ps -axo pid=,ppid=,lstart=,command=` of the rows. */
const ps = (rows: Row[]): string => rows.map(([pid, ppid, second, program, args]) => `${String(pid).padStart(5)} ${String(ppid).padStart(5)} Tue Dec  1 10:${two(Math.floor(second / 60))}:${two(second % 60)} 2026     ${program}${args === undefined ? '' : ` ${args}`}\n`).join('')
/** What PowerShell prints of the rows. */
const cim = (rows: Row[]): string =>
  JSON.stringify(rows.map(([pid, ppid, second, program]) => ({ ProcessId: pid, ParentProcessId: ppid, CreationDate: `2026-12-01T10:${two(Math.floor(second / 60))}:${two(second % 60)}.1234567Z`, Name: program.split('\\').pop(), ExecutablePath: program })))
const pids = (found: Left[]): number[] => found.map((each) => each.pid)

describe('which processes are commands worfy left behind', () => {
  const MAC = '/Users/user/Applications/worfy-stable.app'
  const modules = `${MAC}/Contents/Resources/app.asar.unpacked/node_modules`
  const macCodex = `${modules}/@openai/codex-darwin-arm64/vendor/aarch64-apple-darwin/bin/codex`
  const macClaude = `${modules}/@anthropic-ai/claude-agent-sdk-darwin-arm64/claude`
  const macWorfy = `${MAC}/Contents/MacOS/worfy`
  const WIN = 'C:\\Users\\user\\AppData\\Local\\worfy-stable'
  const winCodex = `${WIN}\\resources\\app.asar.unpacked\\node_modules\\@openai\\codex-win32-x64\\bin\\codex.exe`
  const LIST = 'plugin list --json'
  const WORFY = 500

  it('macOS: the programs of the copy worfy started, and those they started; nothing a person, an agent or another worfy started', () => {
    const commands = commandsOf('darwin', [MAC], ps([
      [WORFY, 1, 10, macWorfy],
      [501, WORFY, 20, macCodex, LIST],
      [502, WORFY, 11, macClaude, '--resume=s1'],
      [503, 502, 12, `${modules}/@anthropic-ai/claude-agent-sdk-darwin-arm64/vendor/ripgrep/rg`, 'x'],
      // An agent of the Session, through a shell: a Codex of the copy, and a script of the copy that another node runs.
      [504, 502, 13, '/bin/zsh', '-c codex'],
      [505, 504, 13, macCodex, 'exec'],
      [506, 502, 14, '/usr/local/bin/node', `${MAC}/Contents/Resources/harness/bin/ticket`],
      // A Terminal card of worfy.
      [507, WORFY, 15, '/bin/zsh', '-l'],
      [508, 507, 16, macCodex],
      // The program of the copy itself, and git, which is not of the copy.
      [509, WORFY, 17, macWorfy, 'hook.js'],
      [510, WORFY, 17, '/usr/bin/git', 'fetch'],
      // A terminal of the person; and a Codex from before worfy, whose parent had the number worfy has now.
      [601, 600, 3, macCodex],
      [600, 1, 2, '/bin/zsh'],
      [602, WORFY, 4, macCodex],
    ]), WORFY)
    expect([...commands]).toEqual([
      [501, '2026-12-01T10:00:20.000Z'],
      [502, '2026-12-01T10:00:11.000Z'],
      [503, '2026-12-01T10:00:12.000Z'],
    ])
    // The number is another program's: nothing under it is worfy's.
    expect(commandsOf('darwin', [MAC], ps([[WORFY, 1, 10, '/bin/zsh'], [501, WORFY, 20, macCodex]]), WORFY).size).toBe(0)
    // A list that does not say when a process started.
    expect(commandsOf('darwin', [MAC], `${WORFY} 1 ${macWorfy}\n501 ${WORFY} ${macCodex}\n`, WORFY).size).toBe(0)
  })

  it('macOS: left behind is the same process, by its start and its program, once its parent is gone', () => {
    const commands: Commands = new Map([[501, '2026-12-01T10:00:20.000Z']])
    const left = (rows: Row[]): number[] => pids(leftBehind('darwin', [MAC], ps(rows), commands))
    expect(left([[501, 1, 20, macCodex, LIST]])).toEqual([501])
    // Its parent runs: worfy still quits, or another command of worfy ends first.
    expect(left([[WORFY, 1, 10, macWorfy], [501, WORFY, 20, macCodex, LIST]])).toEqual([])
    // The number was given out again: another start, or another program.
    expect(left([[501, 1, 21, macCodex, LIST]])).toEqual([])
    expect(left([[501, 1, 20, '/usr/bin/vim', `${macCodex}`]])).toEqual([])
    expect(left([[501, 1, 20, macWorfy]])).toEqual([])
    // Never seen under worfy: `nohup codex &` of a terminal that is closed.
    expect(left([[700, 1, 20, macCodex]])).toEqual([])
    expect(leftBehind('darwin', [MAC], `501 1 ${macCodex}\n`, commands)).toEqual([])
  })

  it('Windows: the same by the lists of PowerShell, where a child keeps the number of a parent that is gone', () => {
    const shell = 'C:\\Windows\\System32\\cmd.exe'
    const commands = commandsOf('win32', [WIN], cim([
      [WORFY, 90, 10, `${WIN}\\worfy.exe`],
      [501, WORFY, 20, winCodex],
      [502, WORFY, 11, `${WIN}\\worfy.exe`],
      [503, WORFY, 12, shell],
      [504, 503, 13, winCodex],
      [505, WORFY, 4, winCodex],
    ]), WORFY)
    expect([...commands.keys()]).toEqual([501])
    const left = (rows: Row[]): Left[] => leftBehind('win32', [WIN], cim(rows), commands)
    expect(left([[501, WORFY, 20, winCodex]])).toEqual([{ pid: 501, line: `501 ${winCodex}`, tree: true }])
    // The number of worfy went to a program that started after the command.
    expect(pids(left([[WORFY, 90, 30, shell], [501, WORFY, 20, winCodex]]))).toEqual([501])
    expect(left([[WORFY, 90, 10, `${WIN}\\worfy.exe`], [501, WORFY, 20, winCodex]])).toEqual([])
    expect(left([[501, WORFY, 21, winCodex]])).toEqual([])
    expect(left([[501, WORFY, 20, shell]])).toEqual([])
    // Programs of the copy the command started go with it; a process older than the command only had a parent of the same number.
    const tool = `${WIN}\\resources\\rg.exe`
    expect(left([[501, WORFY, 20, winCodex], [511, 501, 21, tool], [512, 511, 22, tool]])).toMatchObject([{ tree: true }])
    expect(left([[501, WORFY, 20, winCodex], [511, 501, 5, tool]])).toMatchObject([{ tree: false }])
    expect(left([[501, WORFY, 20, winCodex], [511, 501, 21, tool], [512, 511, 5, tool]])).toMatchObject([{ tree: false }])
    // What an agent started from a shell below it works on: the command alone is ended.
    expect(left([[501, WORFY, 20, winCodex], [511, 501, 21, shell]])).toMatchObject([{ tree: false }])
    expect(left([[501, WORFY, 20, winCodex], [511, 501, 21, tool], [512, 511, 22, shell], [513, 512, 23, winCodex]])).toMatchObject([{ tree: false }])
  })
})

describe('the list of `ps`', () => {
  const own = `  700     1 Mon Dec 28 10:20:00 2026     node`

  it('is refused with words when it does not say when this very process started: no program of the copy would be found in it', () => {
    const unread = (listing: string, why: string): void => expect(() => readableListing(listing, 700)).toThrow(`the list of processes ps printed could not be read (${why}): whether the copy is running is not known, so it stays as it is. Try again`)
    const noStart = 'it does not say when this process started'
    expect(readableListing(`    1     0 Mon Dec 28 10:00:00 2026     /sbin/launchd\n${own}\n`, 700)).toContain(own)
    unread('    1     0 So. 27 Dez. 16:03:50 2026    /sbin/launchd\n  700     1 Mo. 28 Dez. 10:20:00 2026    node\n', noStart)
    unread('  700     1 Mon Dec 99 99:99:99 2026     node\n', noStart)
    unread('  700 node\n', noStart)
    unread('', 'this process is not in it')
    unread(own.replace('700', '701'), 'this process is not in it')
  })

  it.skipIf(WINDOWS)('is looked through as soon as `ps` has printed it', () => {
    const bin = mkdtempSync(join(tmpdir(), 'worfy-ps-'))
    writeFileSync(join(bin, 'ps'), `#!/bin/sh\necho "  ${process.pid}     1 Mo. 28 Dez. 10:20:00 2026    node"\n`, { mode: 0o755 })
    vi.stubEnv('PATH', `${bin}:${process.env.PATH ?? ''}`)
    try {
      expect(() => processListing(process.platform)).toThrow('the list of processes ps printed could not be read')
    } finally {
      vi.unstubAllEnvs()
      removeTestTree(bin)
    }
  })

  it.skipIf(WINDOWS).each([
    { name: 'a German one', locale: { LC_ALL: 'de_DE.UTF-8' } },
    { name: 'C', locale: { LC_ALL: 'C' } },
    { name: 'one this machine does not know', locale: { LC_ALL: undefined, LANG: 'en_XX.UTF-8', LC_COLLATE: 'en_XX.UTF-8' } },
    { name: 'none', locale: { LC_ALL: undefined, LC_CTYPE: undefined, LC_TIME: undefined, LANG: undefined } },
  ])('reads the same whatever the language of the environment is ($name): the dates, and the letters of a path outside ASCII', async ({ locale }) => {
    for (const [name, value] of Object.entries(locale)) vi.stubEnv(name, value)
    const path = '/home/\u043f\u0443\u0442\u044c/worfy-stable.app/Contents/Resources/codex'
    const child = spawn(scriptNode(), ['-e', 'setTimeout(() => {}, 60000); console.log("up")'], { argv0: path, stdio: ['ignore', 'pipe', 'ignore'] })
    try {
      await new Promise((resolve) => child.stdout.once('data', resolve))
      const line = processListing(process.platform).split('\n').find((each) => each.trim().startsWith(`${child.pid ?? 0} `))
      expect(line).toMatch(/^ *\d+ +\d+ +[A-Z][a-z]{2} [A-Z][a-z]{2} [ \d]\d \d\d:\d\d:\d\d \d{4} +\//u)
      expect(line).toContain(`${path} -e`)
    } finally {
      vi.unstubAllEnvs()
      child.kill('SIGKILL')
    }
  })
})

const copyAt = (path: string, which: string): void => {
  mkdirSync(join(path, 'Contents'), { recursive: true })
  writeFileSync(join(path, 'worfy.exe'), 'not a real program')
  writeFileSync(join(path, 'Contents', 'Info.plist'), 'not a real plist')
  writeFileSync(join(path, 'which.txt'), which)
}

describe('the helper of an Update after worfy quit', () => {
  useStandInBuild()
  let target: string
  let said: string[]
  beforeEach(() => {
    target = targetIn('apps', 'worfy-stable')
    copyAt(target, 'current')
    copyAt(previousPaths(process.platform, target).copy, 'previous')
    said = []
    vi.spyOn(process.stderr, 'write').mockImplementation((text) => {
      said.push(String(text))
      return true
    })
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })
  const rollback = (pid: number, options: Pick<Options, 'now' | 'sleep'> & Partial<Options>): string =>
    installStable(['--rollback', target, '--wait-pid', String(pid)], {
      env: { ...process.env, LOCALAPPDATA: local, WORFY_STABLE_PREBUILT: build },
      repo: REPO,
      home: join(dir, 'home'),
      removeFolder: removeTestTree,
      start: () => undefined,
      ...options,
    })
  const which = (): string => readFileSync(join(target, 'which.txt'), 'utf8')
  /** What the helper said of the commands it ended: these lines go to restart.log. */
  const ended = (): string[] => said.filter((line) => line.includes('left behind'))

  const WORFY = 4242
  const CODEX = 4250
  const inCopy = (...parts: string[]): string => join(target, ...parts)
  const codex = (): string => inCopy('Contents', 'Resources', 'bin', WINDOWS ? 'codex.exe' : 'codex')
  const worfyRow = (): Row => [WORFY, 1, 10, WINDOWS ? inCopy('worfy.exe') : inCopy('Contents', 'MacOS', 'worfy')]
  const shell = WINDOWS ? 'C:\\Windows\\System32\\cmd.exe' : '/bin/zsh'
  const list = (rows: Row[]): string => (WINDOWS ? cim(rows) : ps(rows))
  const named = `pid ${CODEX} (${WINDOWS ? 'codex.exe' : 'codex plugin list --json'}), a command worfy left behind,`
  const sent = (signal: string): string => `install-stable: ${named} did not end by itself: ${WINDOWS ? 'taskkill' : signal} sent\n`

  /** A run on a clock that only the pauses move. `rows` is what runs next to worfy, which quits at `quitAt`; `stops`: whether a signal ends its process. */
  const scene = (rows: (clock: number) => Row[], stops: (how: Ending) => boolean = () => true, quitAt = 1_000) => {
    const state = { clock: 0, signals: [] as { at: number; pid: number; hard: boolean; tree: boolean }[] }
    const gone = new Set<number>()
    const quit = (): boolean => state.clock >= quitAt
    const listing = (): string => list([...(quit() ? [] : [worfyRow()]), ...rows(state.clock).filter(([pid]) => !gone.has(pid))])
    const run = (extra: Partial<Options> = {}): string =>
      rollback(WORFY, {
        now: () => state.clock,
        sleep: (wait) => void (state.clock += wait),
        alive: () => !quit(),
        listing,
        end: (_platform, pid, how) => {
          state.signals.push({ at: state.clock - quitAt, pid, ...how })
          if (stops(how)) gone.add(pid)
        },
        ...extra,
      })
    return { state, run, listing }
  }
  /** `codex plugin list --json` of worfy; once worfy has quit macOS gives it to launchd, Windows keeps the number. */
  const helper = (clock: number, quitAt = 1_000): Row => [CODEX, clock < quitAt || WINDOWS ? WORFY : 1, 20, codex(), 'plugin list --json']

  it('a command that hangs gets SIGTERM after 20 s, and the Update goes on; restart.log names it', () => {
    const { state, run } = scene((clock) => [helper(clock)])
    run()
    expect(which()).toBe('previous')
    expect(state.signals).toEqual([{ at: LEFT_GRACE_MS, pid: CODEX, hard: false, tree: true }])
    expect(ended()).toEqual([sent('SIGTERM')])
  })

  it('one that does not listen to SIGTERM is killed 5 s later', () => {
    const { state, run } = scene((clock) => [helper(clock)], ({ hard }) => hard)
    run()
    expect(which()).toBe('previous')
    expect(state.signals.map(({ at, hard }) => [at, hard])).toEqual([[LEFT_GRACE_MS, false], [LEFT_GRACE_MS + LEFT_KILL_MS, true]])
    expect(ended()).toEqual([sent('SIGTERM'), sent('SIGKILL')])
  })

  it('one that ends by itself in the 20 s gets no signal', () => {
    const { state, run } = scene((clock) => (clock < 15_000 ? [helper(clock)] : []))
    run()
    expect(which()).toBe('previous')
    expect(state.signals).toEqual([])
  })

  it('one worfy started while it quit, after the first list, is ended too', () => {
    const { state, run } = scene((clock) => (clock < 500 ? [] : [helper(clock, 6_000)]), () => true, 6_000)
    run()
    expect(which()).toBe('previous')
    expect(state.signals.map(({ at, pid }) => [at, pid])).toEqual([[LEFT_GRACE_MS, CODEX]])
  })

  it('a number given out again right before the signal belongs to another process: no signal', () => {
    let lists = 0
    const { state, run, listing } = scene((clock) => [helper(clock)])
    // At 20 s the look still shows the command; the list read right before the signal shows a process of the same number.
    const again = (): string => {
      if (state.clock - 1_000 < LEFT_GRACE_MS) return listing()
      lists += 1
      return lists === 1 ? listing() : list([[CODEX, 1, 40, shell]])
    }
    run({ listing: again })
    expect(lists).toBeGreaterThan(1)
    expect(which()).toBe('previous')
    expect(state.signals).toEqual([])
    expect(ended()).toEqual([])
  })

  it('what a person started is never ended: a codex without a terminal, and one of a Terminal card, whose shell is gone, are waited for and named', () => {
    const nohup: Row = [CODEX, 1, 20, codex(), 'plugin list --json']
    const reason = (pid: number): string => `the stable copy still ran ${WAIT_LIMIT_MS / 1000} s after worfy quit: quit it, then press Roll back again. Nothing was changed. Still running: pid ${pid}`
    const alone = scene(() => [nohup])
    expect(() => alone.run()).toThrow(reason(CODEX))
    expect(alone.state.signals).toEqual([])

    const card = scene((clock) => (clock < 1_000 ? [[4260, WORFY, 11, shell], [4261, 4260, 12, codex()]] : [[4261, WINDOWS ? 4260 : 1, 12, codex()]]))
    expect(() => card.run()).toThrow(reason(4261))
    expect(card.state.signals).toEqual([])
    expect(which()).toBe('current')
  })

  it('a command the system does not end is a refusal that says what to press', () => {
    const { state, run } = scene((clock) => [helper(clock)], () => false)
    expect(() => run()).toThrow('press Roll back again. Nothing was changed. Still running: pid 4250')
    expect(state.signals).toHaveLength(2)
    expect(which()).toBe('current')

    const refused = scene((clock) => [helper(clock)])
    said = []
    expect(() =>
      refused.run({
        end: () => {
          throw new Error('not allowed')
        },
      }),
    ).toThrow('Still running: pid 4250')
    expect(ended()).toEqual([`install-stable: ${named} could not be ended (not allowed)\n`, `install-stable: ${named} could not be ended (not allowed)\n`])
  })

  // Not on Linux: there a process that lost its parent may go to another one than pid 1, and the Stable copy is not made.
  describe.runIf(process.platform !== 'linux')('with real processes', () => {
    let started: number[] = []
    const alive = (pid: number): boolean => {
      try {
        process.kill(pid, 0)
        return true
      } catch {
        return false
      }
    }
    afterEach(() => {
      for (const pid of started) if (alive(pid)) process.kill(pid, 'SIGKILL')
      started = []
    })
    /** Node under the name `path`: Windows names a process by its file, macOS by the name it was started by (`argv0`). */
    const programAt = (path: string): string => {
      if (!WINDOWS) return scriptNode()
      mkdirSync(dirname(path), { recursive: true })
      try {
        linkSync(scriptNode(), path)
      } catch {
        copyFileSync(scriptNode(), path)
      }
      return path
    }

    it('ends a command that ignores SIGTERM, found by the real list of processes, and nothing else', { timeout: ms(60_000) }, async () => {
      const worfyName = inCopy('Contents', 'MacOS', WINDOWS ? 'host.exe' : 'host')
      const codexName = codex()
      const files = { pids: join(dir, 'pids.json'), ready: join(dir, 'ready') }
      const stubborn = `process.on('SIGTERM', () => {}); setInterval(() => {}, 1000); require('node:fs').writeFileSync(${JSON.stringify(files.ready)}, '')`
      // The stand-in of worfy starts the command, `detached` so that Windows does not end it with its parent.
      const host = `
        const child = require('node:child_process').spawn(${JSON.stringify(programAt(codexName))}, ['-e', ${JSON.stringify(stubborn)}], { argv0: ${JSON.stringify(codexName)}, detached: true, stdio: 'ignore', windowsHide: true })
        child.unref()
        setInterval(() => {}, 1000)
        require('node:fs').writeFileSync(${JSON.stringify(files.pids)}, JSON.stringify([process.pid, child.pid]))`
      // Through a node that ends at once: a child of this process would stay a zombie while the install blocks it.
      const launcher = `
        const start = (file, name, code) => { const child = require('node:child_process').spawn(file, ['-e', code], { argv0: name, detached: true, stdio: 'ignore', windowsHide: true }); child.unref(); return child.pid }
        start(${JSON.stringify(programAt(worfyName))}, ${JSON.stringify(worfyName)}, ${JSON.stringify(host)})
        console.log(start(${JSON.stringify(scriptNode())}, 'bystander', 'setTimeout(() => {}, 60000)'))`
      const bystander = Number(execFileSync(scriptNode(), ['-e', launcher], { encoding: 'utf8' }).trim())
      started.push(bystander)
      await vi.waitFor(() => expect([files.pids, files.ready].map((file) => existsSync(file))).toEqual([true, true]), { timeout: ms(20_000) })
      const [worfy, command] = JSON.parse(readFileSync(files.pids, 'utf8')) as [number, number]
      started.push(worfy, command)
      expect(commandsOf(process.platform, [target], processListing(process.platform), worfy).has(command)).toBe(true)

      // The clock runs 5 s ahead with each pause; the first pause, after the first list, is the quit of worfy.
      let clock = 0
      let quit = false
      rollback(worfy, {
        now: () => clock,
        sleep: () => {
          if (!quit) process.kill(worfy, 'SIGKILL')
          quit = true
          clock += 5_000
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200)
        },
      })
      expect(which()).toBe('previous')
      expect(alive(command)).toBe(false)
      expect(alive(bystander)).toBe(true)
      expect(ended().map((line) => line.split(' ').at(-2))).toEqual(WINDOWS ? ['taskkill'] : ['SIGTERM', 'SIGKILL'])
      expect(ended().every((line) => line.includes(`pid ${command} (`))).toBe(true)
    })
  })
})
