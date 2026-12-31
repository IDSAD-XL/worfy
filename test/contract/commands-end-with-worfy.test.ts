// The commands worfy runs from its own copy end with worfy (worfy-polish ticket 575): `codex` and `claude` of the Harness
// installer, the tools of the first-run checks, a Codex app-server. The time limit of each is worfy's, so one that hangs
// would go on for ever once worfy quit, and an Update waited for it in vain. A process stands for worfy here: a node that
// runs the real modules, bundled as the app's own build bundles them, starts one command of each kind and then exits. The
// commands are nodes that never answer. Whatever is left is ended by the pid it wrote down.
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runTool, type Tool } from '../../src/main/harness/install'
import { followCopyCommands } from '../../src/main/update/left-commands'
import { readUpdateState } from '../../src/main/update/state'
import { killRunningHarnessScripts, noteCopyCommands } from '../../src/main/workflow/profile'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

const require = createRequire(import.meta.url)
/** esbuild, as vite (a dev dependency) has it: the bundler electron-vite's own builds run on. */
const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild') as { build(options: Record<string, unknown>): Promise<unknown> }
const MAIN = join(import.meta.dirname, '..', '..', 'src', 'main')

let root: string
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-commands-end-')))
})
afterEach(() => {
  // Else the commands of the next test are written into the state of Update of this one, in its folder made again.
  noteCopyCommands(null)
  removeTestTree(root)
})

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** The code of a command that writes its pid to `file` and never answers; `stubborn`: nor does it listen to SIGTERM. */
const silent = (file: string, stubborn = false): string =>
  `${stubborn ? `process.on('SIGTERM', () => {}); ` : ''}setInterval(() => {}, 1000); require('node:fs').writeFileSync(${JSON.stringify(file)}, String(process.pid))`

const KINDS = ['installer', 'first-run', 'app-server'] as const

/** worfy as a process: it starts a silent command of each kind, and exits when its stdin ends. */
async function worfy(): Promise<ChildProcess> {
  const from = (...parts: string[]): string => JSON.stringify(join(MAIN, ...parts))
  const entry = join(root, 'worfy.ts')
  const bundle = join(root, 'worfy.cjs')
  const codeOf = (kind: (typeof KINDS)[number]): string => JSON.stringify(silent(join(root, kind)))
  writeFileSync(
    entry,
    `import { spawn } from 'node:child_process'
import { runTool as runInstaller } from ${from('harness', 'install')}
import { runTool as runCheck } from ${from('first-run', 'tools')}
import { CodexAppServer } from ${from('vendors', 'codex', 'app-server')}
import { followCopyCommands } from ${from('update', 'left-commands')}
void followCopyCommands(${JSON.stringify(join(root, 'state.json'))})
const node = ${JSON.stringify(scriptNode())}
const runtime = { packaged: false, resourcesPath: '', platform: process.platform, arch: process.arch }
void runInstaller({ binary: node, command: 'codex', product: 'Codex', env: process.env }, ['-e', ${codeOf('installer')}])
void runCheck(node, ['-e', ${codeOf('first-run')}], process.env, 60_000)
void CodexAppServer.start({ runtime, appPath: '', clientVersion: '0', cwd: process.cwd(), env: { ...process.env, WORFY_CODEX: 'fake' }, onEvent: () => undefined, spawnProcess: (_file, _args, options) => spawn(node, ['-e', ${codeOf('app-server')}], options) })
process.stdin.on('end', () => process.exit(0)).resume()
`,
  )
  await esbuild.build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', outfile: bundle, external: ['electron'], logLevel: 'silent' })
  return spawn(scriptNode(), [bundle], { cwd: root, stdio: ['pipe', 'ignore', 'inherit'], windowsHide: true })
}

describe('a command that never answers', () => {
  it('is gone once worfy has exited, whichever part of worfy ran it', { timeout: ms(60_000) }, async () => {
    const parent = await worfy()
    const exited = new Promise((resolve) => parent.once('exit', resolve))
    let pids: number[] = []
    try {
      await vi.waitFor(() => expect(KINDS.filter((kind) => !existsSync(join(root, kind)) || readFileSync(join(root, kind), 'utf8') === '')).toEqual([]), { timeout: ms(30_000) })
      pids = KINDS.map((kind) => Number(readFileSync(join(root, kind), 'utf8')))
      expect(pids.map(alive)).toEqual([true, true, true])
      parent.stdin?.end()
      expect(await exited).toBe(0)
      await vi.waitFor(() => expect(KINDS.filter((_kind, at) => alive(pids[at] ?? 0))).toEqual([]), { timeout: ms(10_000) })
    } finally {
      for (const pid of pids) if (alive(pid)) process.kill(pid, 'SIGKILL')
      if (parent.exitCode === null) parent.kill('SIGKILL')
    }
  })

  it('is stopped by the next worfy when the one that ran it fell over', { timeout: ms(60_000) }, async () => {
    const parent = await worfy()
    const exited = new Promise((resolve) => parent.once('exit', resolve))
    const file = join(root, 'state.json')
    // The program of the first-run check is not of the copy: no Update waits for it.
    const ofCopy = ['installer', 'app-server'] as const
    let pids: number[] = []
    try {
      await vi.waitFor(() => expect(KINDS.filter((kind) => !existsSync(join(root, kind)) || readFileSync(join(root, kind), 'utf8') === '')).toEqual([]), { timeout: ms(30_000) })
      pids = KINDS.map((kind) => Number(readFileSync(join(root, kind), 'utf8')))
      const left = ofCopy.map((kind) => pids[KINDS.indexOf(kind)] as number)
      expect(readUpdateState(file).commands?.map(({ pid }) => pid).sort()).toEqual([...left].sort())
      parent.kill('SIGKILL')
      await exited
      // On Windows the system ends what a node started when that node ends.
      if (process.platform !== 'win32') expect(pids.map(alive)).toEqual([true, true, true])
      await followCopyCommands(file)
      await vi.waitFor(() => expect(left.map(alive)).toEqual([false, false]), { timeout: ms(10_000) })
      if (process.platform !== 'win32') expect(alive(pids[KINDS.indexOf('first-run')] as number)).toBe(true)
      expect(readUpdateState(file).commands).toBeUndefined()
    } finally {
      for (const pid of pids) if (alive(pid)) process.kill(pid, 'SIGKILL')
      if (parent.exitCode === null && parent.signalCode === null) parent.kill('SIGKILL')
    }
  })

  it('gets no signal once its own process has ended and only a child of it holds the pipe: the number may be another process`s', { timeout: ms(60_000) }, async () => {
    const [held, stop] = [join(root, 'held'), join(root, 'stop')]
    const child = `const fs = require('node:fs'); setInterval(() => { if (fs.existsSync(${JSON.stringify(stop)})) process.exit(0) }, 50); setTimeout(() => process.exit(0), 60_000); fs.writeFileSync(${JSON.stringify(held)}, process.argv[1])`
    // On Windows the system ends what a node started when that node ends, unless it was started detached (libuv's job object).
    const wrapper = `require('node:child_process').spawn(${JSON.stringify(scriptNode())}, ['-e', ${JSON.stringify(child)}, String(process.pid)], { stdio: 'inherit', windowsHide: true, detached: ${String(process.platform === 'win32')} }).unref()`
    const tool: Tool = { binary: scriptNode(), command: 'codex', product: 'Codex', env: process.env }
    const run = runTool(tool, ['-e', wrapper], ms(50_000))
    try {
      await vi.waitFor(() => expect(existsSync(held) ? readFileSync(held, 'utf8') : '').toMatch(/^\d+$/u), { timeout: ms(20_000) })
      const pid = Number(readFileSync(held, 'utf8'))
      await vi.waitFor(() => expect(alive(pid)).toBe(false), { timeout: ms(10_000) })
      const kill = vi.spyOn(process, 'kill').mockImplementation(() => true)
      try {
        killRunningHarnessScripts()
        expect(kill).not.toHaveBeenCalled()
      } finally {
        kill.mockRestore()
      }
    } finally {
      writeFileSync(stop, '')
      await run
    }
  })

  it('of the installer is stopped at its limit also when it does not listen to SIGTERM', { timeout: ms(30_000) }, async () => {
    const file = join(root, 'stubborn')
    const tool: Tool = { binary: scriptNode(), command: 'codex', product: 'Codex', env: process.env }
    const run = runTool(tool, ['-e', silent(file, true)], ms(3_000))
    await expect(run).rejects.toThrow('was stopped (timeout)')
    expect(alive(Number(readFileSync(file, 'utf8')))).toBe(false)
  })
})
