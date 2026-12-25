// The status line bridge against the JSON Claude Code passes to the status line command (shape
// recorded from Claude Code 2.1.284, ticket 22): it copies `rate_limits` and nothing else into
// statusline-limits.json in worfy's data folder and passes stdin to the user's own command.
// The work is done by scripts/statusline-bridge.mjs (Node, worfy-windows ticket 08); every case runs
// against it and, where /bin/sh is, against the entry scripts/statusline-bridge.sh that the user's
// `statusLine` names. Last, the copy in the Harness home that runs with the app gone
// (worfy-harness-standalone ticket 04).
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, relative, win32 } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FirstRunActions, type ActionResult } from '../../src/main/first-run/actions'
import { bridgeFile, bridgeOf, statusLineCommandOf, withBridge } from '../../src/main/harness/status-line'
import { type BuildKind, dataRoot, harnessHome } from '../../src/main/storage/paths'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { shellStub } from '../shell-stub'
import { ms } from '../time-scale'

const MJS = join(__dirname, '..', '..', 'scripts', 'statusline-bridge.mjs')
const SH = join(__dirname, '..', '..', 'scripts', 'statusline-bridge.sh')
const WINDOWS = process.platform === 'win32'

const RATE_LIMITS = { five_hour: { used_percentage: 29, resets_at: 1791202800 }, seven_day: { used_percentage: 9, resets_at: 1791777600 } }
const STATUS = {
  session_id: '00000000-0000-4000-8000-000000000001',
  transcript_path: '/Users/someone/.claude/projects/x/00000000-0000-4000-8000-000000000001.jsonl',
  cwd: '/Users/someone/project',
  model: { id: 'claude-haiku-4-5-20251001', display_name: 'Haiku 4.5' },
  version: '2.1.284',
  cost: { total_cost_usd: 0.001 },
  rate_limits: RATE_LIMITS,
}

let scratch: string
let home: string
let dataDir: string

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-bridge-')))
  home = join(scratch, 'home')
  dataDir = join(scratch, 'data')
  mkdirSync(home)
  mkdirSync(dataDir)
})

afterEach(() => {
  removeTestTree(scratch)
})

type Entry = 'mjs' | 'sh'

/**
 * Runs the bridge with a HOME of the test's own; on Windows also USERPROFILE, which os.homedir()
 * reads there, so the default data folders are never the user's real ones.
 */
function run(entry: Entry, stdin: string, args: string[] = [], env: Record<string, string> = { WORFY_DATA_DIR: dataDir }) {
  const base: Record<string, string> = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home }
  if (WINDOWS) Object.assign(base, { USERPROFILE: home, SystemRoot: process.env.SystemRoot ?? 'C:\\Windows' })
  const [file, fileArgs] = entry === 'mjs' ? [scriptNode(), [MJS]] : ['/bin/sh', [SH]]
  const result = spawnSync(file, [...fileArgs, ...args], { input: stdin, encoding: 'utf8', timeout: SPAWN_TIMEOUT_MS, env: { ...base, ...env } })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

/** No outer spawnSync waits for ever: a bridge that hangs fails its test (review round 4 of PR #200). */
const SPAWN_TIMEOUT_MS = ms(30_000)

/**
 * A run through an async spawn, for input past the size of a pipe buffer: spawnSync with such an
 * `input` sometimes never returned on macOS, and it blocks the test worker, so no test timeout
 * fires. Killed after `timeoutMs`; the status is then null.
 */
function runAsync(file: string, args: string[], stdin: string, options: { env?: Record<string, string>; cwd?: string; timeoutMs?: number } = {}): Promise<{ status: number | null; stdout: string }> {
  const base: Record<string, string> = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home, WORFY_DATA_DIR: dataDir }
  if (WINDOWS) Object.assign(base, { USERPROFILE: home, SystemRoot: process.env.SystemRoot ?? 'C:\\Windows' })
  return new Promise((done) => {
    const child = spawn(file, args, { cwd: options.cwd, env: { ...base, ...options.env }, stdio: ['pipe', 'pipe', 'ignore'] })
    let stdout = ''
    const timer = setTimeout(() => child.kill('SIGKILL'), options.timeoutMs ?? 20_000)
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')))
    child.stdin.on('error', () => undefined)
    child.on('error', () => done({ status: null, stdout }))
    child.on('close', (status) => {
      clearTimeout(timer)
      done({ status, stdout })
    })
    child.stdin.end(stdin)
  })
}

const written = (dir = dataDir, file = 'statusline-limits.json'): unknown => JSON.parse(readFileSync(join(dir, file), 'utf8'))

/** The default data folder of a build kind under the test's home, as src/main/storage/paths.ts names it. */
const defaultDataDir = (kind: BuildKind): string => join(home, relative(homedir(), dataRoot({}, kind)))

const ENTRIES: Entry[] = WINDOWS ? ['mjs'] : ['mjs', 'sh']

describe.each(ENTRIES)('statusline-bridge (%s)', (entry) => {
  it('writes rate_limits and nothing else of the status line JSON', () => {
    expect(run(entry, JSON.stringify(STATUS))).toEqual({ status: 0, stdout: '', stderr: '' })
    expect(written()).toEqual(RATE_LIMITS)
    expect(readdirSync(dataDir)).toEqual(['statusline-limits.json'])
  })

  it('gives the wrapped status line command the same stdin and passes its output and exit code through', () => {
    const result = run(entry, JSON.stringify(STATUS), [`grep -o '"display_name":"[^"]*"'; exit 3`])
    expect(result).toMatchObject({ status: 3, stdout: '"display_name":"Haiku 4.5"\n' })
    expect(written()).toEqual(RATE_LIMITS)
  })

  it('leaves the file alone when the status line JSON has no rate_limits or is not JSON', () => {
    run(entry, JSON.stringify(STATUS))
    expect(run(entry, JSON.stringify({ ...STATUS, rate_limits: undefined, cwd: '/elsewhere' }), ['cat >/dev/null; echo ok'])).toMatchObject({ status: 0, stdout: 'ok\n' })
    expect(run(entry, '{"rate_limits": "soon"}')).toMatchObject({ status: 0 })
    expect(run(entry, '{"rate_limits": [1, 2]}')).toMatchObject({ status: 0 })
    expect(run(entry, 'not json', ['echo still here'])).toMatchObject({ status: 0, stdout: 'still here\n' })
    expect(written()).toEqual(RATE_LIMITS)
    expect(readdirSync(dataDir)).toEqual(['statusline-limits.json'])
  })

  it('writes nowhere when the data directory does not exist', () => {
    const missing = join(scratch, 'no-worfy-yet')
    expect(run(entry, JSON.stringify(STATUS), [], { WORFY_DATA_DIR: missing })).toMatchObject({ status: 0 })
    expect(existsSync(missing)).toBe(false)
    // Without WORFY_DATA_DIR the defaults are under this home, which has none of them.
    expect(run(entry, JSON.stringify(STATUS), [], {})).toMatchObject({ status: 0 })
    expect(readdirSync(home)).toEqual([])
  })

  it('without WORFY_DATA_DIR writes to the packaged and the dev data folders that paths.ts names', () => {
    const packaged = defaultDataDir('packaged')
    const dev = defaultDataDir('dev')
    expect(packaged).not.toBe(dev)
    mkdirSync(packaged, { recursive: true })
    mkdirSync(dev, { recursive: true })
    expect(run(entry, JSON.stringify(STATUS), [], {})).toEqual({ status: 0, stdout: '', stderr: '' })
    expect(written(packaged)).toEqual(RATE_LIMITS)
    expect(written(dev)).toEqual(RATE_LIMITS)
    expect(readdirSync(packaged)).toEqual(['statusline-limits.json'])
    expect(readdirSync(dev)).toEqual(['statusline-limits.json'])
  })

  it('without WORFY_DATA_DIR writes only to the data folders that exist', () => {
    const dev = defaultDataDir('dev')
    mkdirSync(dev, { recursive: true })
    expect(run(entry, JSON.stringify(STATUS), [], { WORFY_DATA_DIR: '' })).toMatchObject({ status: 0 })
    expect(written(dev)).toEqual(RATE_LIMITS)
    expect(existsSync(defaultDataDir('packaged'))).toBe(false)
  })

  it('with WORFY_DATA_DIR writes there and leaves the default data folders alone', () => {
    const packaged = defaultDataDir('packaged')
    const dev = defaultDataDir('dev')
    mkdirSync(packaged, { recursive: true })
    mkdirSync(dev, { recursive: true })
    expect(run(entry, JSON.stringify(STATUS))).toMatchObject({ status: 0 })
    expect(written()).toEqual(RATE_LIMITS)
    expect(readdirSync(packaged)).toEqual([])
    expect(readdirSync(dev)).toEqual([])
  })

  // worfy-accounts ticket 07: the folder of a Vendor account other than the first names it, and its Limits get a file of
  // their own; the first account's name keeps the file of before accounts, and a name that is not an id writes nothing.
  it('with --worfy-account writes the file of that account, still runs the user command, and never one of another shape', () => {
    expect(run(entry, JSON.stringify(STATUS), ['--worfy-account', 'work0000example', 'cat >/dev/null; echo ok'])).toEqual({ status: 0, stdout: 'ok\n', stderr: '' })
    expect(written(dataDir, 'statusline-limits-work0000example.json')).toEqual(RATE_LIMITS)
    expect(readdirSync(dataDir)).toEqual(['statusline-limits-work0000example.json'])
    expect(run(entry, JSON.stringify(STATUS), ['--worfy-account', 'claude-first'])).toEqual({ status: 0, stdout: '', stderr: '' })
    expect(written()).toEqual(RATE_LIMITS)
    for (const bad of ['../x', 'Work0000example', 'a@example.com']) {
      expect(run(entry, JSON.stringify(STATUS), ['--worfy-account', bad, 'echo still here'])).toMatchObject({ status: 0, stdout: 'still here\n' })
    }
    expect(readdirSync(dataDir).sort()).toEqual(['statusline-limits-work0000example.json', 'statusline-limits.json'])
  })
})

/** The lines of a script without its comments. */
const codeOf = (path: string): string[] =>
  readFileSync(path, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => line.replace(/(^|\s)(#|\/\/).*$/, '').trim())
    .filter((line) => line !== '' && !line.startsWith('#!'))

describe('statusline-bridge scripts', () => {
  // Both ship in the .app (worfy-harness ticket 15) and run from there, with no checkout of the
  // repository next to them: their commands name no path of the owner's machine or of the repository.
  it('name no path of a checkout in their executable lines; the entry names only the .mjs next to it', () => {
    const mjs = codeOf(MJS)
    expect(mjs.join('\n')).toContain('rateLimitsOf')
    const sh = codeOf(SH)
    expect(sh.join('\n')).toContain(`[ "$(printf '%s' "$input" | node "$here/statusline-bridge.mjs" --worfy-limits-only 2>/dev/null)" = written ]`)
    for (const line of [...mjs, ...sh]) {
      expect(line).not.toContain('/Users/')
      expect(line).not.toContain('CanvasForAI')
      expect(line).not.toContain('scripts/')
    }
    expect(mjs.join('\n')).not.toContain('statusline-bridge')
    expect(sh.join('\n').replaceAll('$here/statusline-bridge.mjs', '')).not.toContain('statusline-bridge')
  })

  // Review round 2 of PR #200: readFileSync(0) failed with EAGAIN past 64 KB on a pipe, and stray
  // bytes after the JSON made the script write nothing while it exited 0.
  it('reads a status line JSON over 64 KB, and the first object of JSON followed by stray bytes', async () => {
    const big = JSON.stringify({ ...STATUS, padding: 'x'.repeat(70_000) })
    expect(await runAsync(scriptNode(), [MJS, 'cat >/dev/null; echo ok'], big)).toMatchObject({ status: 0, stdout: 'ok\n' })
    expect(written()).toEqual(RATE_LIMITS)
    rmSync(join(dataDir, 'statusline-limits.json'))
    expect(run('mjs', `${JSON.stringify(STATUS)}\n{"not": "closed"`)).toMatchObject({ status: 0 })
    expect(written()).toEqual(RATE_LIMITS)
    rmSync(join(dataDir, 'statusline-limits.json'))
    expect(run('mjs', `  ${JSON.stringify({ ...STATUS, note: 'a } and a " inside' })} junk`)).toMatchObject({ status: 0 })
    expect(written()).toEqual(RATE_LIMITS)
    // Arrays nest like objects, brackets inside strings do not (review round 3).
    rmSync(join(dataDir, 'statusline-limits.json'))
    expect(run('mjs', `${JSON.stringify({ tags: [1, [2, { a: '] }' }]], ...STATUS, after: [] })} ] junk`)).toMatchObject({ status: 0 })
    expect(written()).toEqual(RATE_LIMITS)
  })

  // Review round 4 of PR #200: the script gave the user command its stdin through spawnSync's
  // `input`; at 70 KB that call sometimes never returned on macOS (the command had read everything
  // and got no end of input), and the status line hung with it. On Windows this is the call that
  // runs the user's command.
  it('gives the user command a status line JSON over 64 KB and returns, 30 runs in a row', async () => {
    const big = JSON.stringify({ ...STATUS, padding: 'x'.repeat(70_000) })
    for (let round = 0; round < 30; round += 1) {
      expect(await runAsync(scriptNode(), [MJS, 'wc -c'], big), `run ${round}`).toMatchObject({ status: 0, stdout: expect.stringMatching(new RegExp(`^\\s*${big.length}\\s*$`)) })
    }
    expect(written()).toEqual(RATE_LIMITS)
  }, ms(180_000))

  it('runs a user command that does not read its stdin, with its output and exit code', async () => {
    const big = JSON.stringify({ ...STATUS, padding: 'x'.repeat(300_000) })
    expect(await runAsync(scriptNode(), [MJS, 'echo hi; exit 4'], big)).toEqual({ status: 4, stdout: 'hi\n' })
    expect(written()).toEqual(RATE_LIMITS)
  })

  it('answers with the exit code of the user command, and stops waiting for one that outlives the time limit', async () => {
    const { runCommand, COMMAND_TIMEOUT_MS } = await bridge()
    expect(COMMAND_TIMEOUT_MS).toBe(10_000)
    expect(await runCommand('exit 7', '')).toBe(7)
    const started = Date.now()
    expect(await runCommand('sleep 4', '', 300)).toBe(1)
    expect(Date.now() - started).toBeLessThan(3000)
  })

  it(`with ${'--worfy-limits-only'} prints written when it wrote the file, and exits 2 with nothing when it did not`, () => {
    expect(run('mjs', JSON.stringify(STATUS), ['--worfy-limits-only'])).toEqual({ status: 0, stdout: 'written\n', stderr: '' })
    expect(run('mjs', JSON.stringify({ ...STATUS, rate_limits: undefined }), ['--worfy-limits-only'])).toEqual({ status: 2, stdout: '', stderr: '' })
    expect(run('mjs', 'not json', ['--worfy-limits-only'])).toEqual({ status: 2, stdout: '', stderr: '' })
    expect(run('mjs', JSON.stringify(STATUS), ['--worfy-limits-only'], { WORFY_DATA_DIR: join(scratch, 'missing') })).toEqual({ status: 2, stdout: '', stderr: '' })
  })

  it('writes the file with no jq anywhere on PATH', () => {
    const emptyPath = join(scratch, 'empty-path')
    mkdirSync(emptyPath)
    const result = spawnSync(scriptNode(), [MJS], { input: JSON.stringify(STATUS), encoding: 'utf8', timeout: SPAWN_TIMEOUT_MS, env: { PATH: emptyPath, HOME: home, USERPROFILE: home, WORFY_DATA_DIR: dataDir } })
    expect(result).toMatchObject({ status: 0, stdout: '', stderr: '' })
    expect(written()).toEqual(RATE_LIMITS)
  })
})

// The entry the user's `statusLine` names on macOS: whatever happens to node, the user's own line
// keeps its output and exit code, and the Limits are written through jq as before (round 1 of the
// review of PR #200). A PATH of its own holds only the tools the entry uses, and a `node` stub.
describe.skipIf(WINDOWS)('statusline-bridge.sh without a working node', () => {
  // Asked while the tests are collected, also on Windows, where there is no /bin/sh: then null.
  const tool = (name: string): string | null => (spawnSync('/bin/sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).stdout ?? '').trim() || null
  const JQ = tool('jq')
  const STUBS = {
    // An asdf or mise shim with no version selected.
    fails: ['echo "No version is set for command node" >&2', 'exit 126'],
    // A Node too old for `?.`.
    old: ["echo \"SyntaxError: Unexpected token '.'\" >&2", 'exit 1'],
    // A `node` that exits 0 without running the script.
    silent: ['exit 0'],
  }

  /** `node`: a stub, the real one, or none. */
  function binDir(node: keyof typeof STUBS | 'real' | null, withJq = true): string {
    const dir = join(scratch, 'bin')
    mkdirSync(dir)
    for (const name of ['cat', 'mv', 'rm', 'sh', 'grep', ...(withJq ? ['jq'] : [])]) {
      const found = tool(name)
      if (found) symlinkSync(found, join(dir, name))
    }
    if (node === 'real') symlinkSync(scriptNode(), join(dir, 'node'))
    else if (node !== null) shellStub(join(dir, 'node'), STUBS[node])
    return dir
  }

  it('with node and no jq, writes the Limits through the Node script', () => {
    const result = spawnSync('/bin/sh', [SH, `grep -o '"display_name":"[^"]*"'; exit 3`], { input: JSON.stringify(STATUS), encoding: 'utf8', timeout: SPAWN_TIMEOUT_MS, env: { PATH: binDir('real', false), HOME: home, WORFY_DATA_DIR: dataDir } })
    expect(result).toMatchObject({ status: 3, stdout: '"display_name":"Haiku 4.5"\n', stderr: '' })
    expect(written()).toEqual(RATE_LIMITS)
  })

  it('with node, writes the Limits of a status line JSON over 64 KB and of JSON followed by stray bytes', async () => {
    const path = binDir('real', false)
    for (const input of [JSON.stringify({ ...STATUS, padding: 'x'.repeat(70_000) }), `${JSON.stringify(STATUS)} junk`]) {
      rmSync(join(dataDir, 'statusline-limits.json'), { force: true })
      expect(await runAsync('/bin/sh', [SH, 'cat >/dev/null; echo ok'], input, { env: { PATH: path } })).toEqual({ status: 0, stdout: 'ok\n' })
      expect(written()).toEqual(RATE_LIMITS)
    }
  })

  const userLine = `grep -o '"display_name":"[^"]*"'; exit 3`

  it.each([
    ['no node on PATH', null],
    ['a node that fails', 'fails'],
    ['a node too old for the script', 'old'],
    ['a node that exits 0 without running the script', 'silent'],
  ] as const)('with %s, runs the user command with its output and exit code, and writes the Limits through jq', (_case, node) => {
    const result = spawnSync('/bin/sh', [SH, userLine], { input: JSON.stringify(STATUS), encoding: 'utf8', timeout: SPAWN_TIMEOUT_MS, env: { PATH: binDir(node), HOME: home, WORFY_DATA_DIR: dataDir } })
    expect(result).toMatchObject({ status: 3, stdout: '"display_name":"Haiku 4.5"\n', stderr: '' })
    if (JQ !== null) expect(written()).toEqual(RATE_LIMITS)
  })

  // worfy-accounts ticket 07: the jq path names the file by the account as the Node script does, and an id of another
  // shape writes nothing there either. Only the test's data folder is written.
  it.skipIf(JQ === null)('with no node, writes the file of the account --worfy-account names through jq, and nothing for an id of another shape', () => {
    const env = { PATH: binDir(null), HOME: home, WORFY_DATA_DIR: dataDir }
    const named = spawnSync('/bin/sh', [SH, '--worfy-account', 'work0000example', userLine], { input: JSON.stringify(STATUS), encoding: 'utf8', timeout: SPAWN_TIMEOUT_MS, env })
    expect(named).toMatchObject({ status: 3, stdout: '"display_name":"Haiku 4.5"\n', stderr: '' })
    expect(written(dataDir, 'statusline-limits-work0000example.json')).toEqual(RATE_LIMITS)
    const bad = spawnSync('/bin/sh', [SH, '--worfy-account', 'Work0000example', userLine], { input: JSON.stringify(STATUS), encoding: 'utf8', timeout: SPAWN_TIMEOUT_MS, env })
    expect(bad).toMatchObject({ status: 3, stdout: '"display_name":"Haiku 4.5"\n' })
    expect(readdirSync(dataDir)).toEqual(['statusline-limits-work0000example.json'])
  })

  it('without node and jq, still runs the user command and writes nothing', () => {
    const result = spawnSync('/bin/sh', [SH, userLine], { input: JSON.stringify(STATUS), encoding: 'utf8', timeout: SPAWN_TIMEOUT_MS, env: { PATH: binDir(null, false), HOME: home, WORFY_DATA_DIR: dataDir } })
    expect(result).toMatchObject({ status: 3, stdout: '"display_name":"Haiku 4.5"\n', stderr: '' })
    expect(readdirSync(dataDir)).toEqual([])
  })

  /** A folder like Contents/Resources: the entry (executable or not) and the Node script next to it. */
  function appDir(executable = true): string {
    const app = join(scratch, 'app')
    mkdirSync(app)
    writeFileSync(join(app, 'statusline-bridge.sh'), readFileSync(SH), { mode: executable ? 0o755 : 0o644 })
    writeFileSync(join(app, 'statusline-bridge.mjs'), readFileSync(MJS))
    return app
  }

  // Review rounds 3 and 4 of PR #200: run by bare name, `$0` has no `/` and does not say where the
  // entry is. `.` ran a statusline-bridge.mjs of Claude Code's cwd (the user's project); `command -v`
  // names a file under the cwd too when PATH has `.` in it. So a bare name never runs node.
  it.each([
    ['found on PATH, from a folder with a statusline-bridge.mjs of its own', 'project', 'app'],
    ['opened in the current folder, with . on PATH', 'app', '.'],
  ] as const)('run by bare name, %s, never runs node and writes the Limits through jq', (_case, cwdName, pathEntry) => {
    const app = appDir()
    const project = join(scratch, 'project')
    mkdirSync(project)
    writeFileSync(join(project, 'statusline-bridge.mjs'), "console.log('written')\n")
    const bin = binDir(null)
    // A `node` that records that it ran, and claims the Limits are written.
    const ran = join(scratch, 'node-ran')
    shellStub(join(bin, 'node'), [`: >'${ran}'`, 'echo written'])
    const env = { PATH: `${bin}:${pathEntry === 'app' ? app : '.'}`, HOME: home, WORFY_DATA_DIR: dataDir }
    const result = spawnSync('/bin/sh', ['statusline-bridge.sh', 'cat >/dev/null; echo ok'], { cwd: cwdName === 'app' ? app : project, input: JSON.stringify(STATUS), encoding: 'utf8', timeout: SPAWN_TIMEOUT_MS, env })
    expect(existsSync(ran)).toBe(false)
    // A sh that does not look a script up on PATH (dash) cannot open the first case at all.
    if (cwdName === 'app') expect(result).toMatchObject({ status: 0, stdout: 'ok\n' })
    if (result.status === 0 && JQ !== null) expect(written()).toEqual(RATE_LIMITS)
  })

  it.each([
    ['a relative path with a slash', true, './statusline-bridge.sh'],
    ['the absolute path of a copy that is not executable', false, null],
  ] as const)('run by %s, takes the .mjs next to itself', (_case, executable, relative) => {
    const app = appDir(executable)
    // No jq: the Limits can only come from the .mjs.
    const env = { PATH: binDir('real', false), HOME: home, WORFY_DATA_DIR: dataDir }
    const result = spawnSync('/bin/sh', [relative ?? join(app, 'statusline-bridge.sh'), 'cat >/dev/null; echo ok'], { cwd: relative === null ? scratch : app, input: JSON.stringify(STATUS), encoding: 'utf8', timeout: SPAWN_TIMEOUT_MS, env })
    expect(result).toMatchObject({ status: 0, stdout: 'ok\n' })
    expect(written()).toEqual(RATE_LIMITS)
  })

  it('gives the user command stdin byte for byte, trailing newlines included', () => {
    const input = `${JSON.stringify(STATUS)}\n\n`
    const result = spawnSync('/bin/sh', [SH, 'cat'], { input, encoding: 'utf8', timeout: SPAWN_TIMEOUT_MS, env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home, WORFY_DATA_DIR: dataDir } })
    expect(result).toMatchObject({ status: 0, stdout: input })
  })
})

interface Bridge {
  COMMAND_TIMEOUT_MS: number
  runCommand: (command: string, input: string, timeoutMs?: number) => Promise<number>
  limitsFolders: (env: Record<string, string | undefined>, platform: NodeJS.Platform, home?: string) => string[]
  commandRunner: (command: string, platform: NodeJS.Platform, env: Record<string, string | undefined>, exists: (path: string) => boolean) => { file: string; args: string[]; shell: boolean }
  LIMITS_FILE: string
  WRITE_EVERY_MS: number
  writeLimits: (folders: string[], limits: string, now?: number) => number
}
const bridge = async (): Promise<Bridge> => (await import(pathToFileURL(MJS).href)) as Bridge

// worfy-windows ticket 28: the removal of the temporary file had no test.
describe('statusline-bridge.mjs: writeLimits', () => {
  let scratch: string

  beforeEach(() => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-statusline-write-')))
  })

  afterEach(() => {
    removeTestTree(scratch)
  })

  it('a folder whose Limits file cannot be replaced is left without the temporary file; the other folders get theirs', async () => {
    const { LIMITS_FILE, writeLimits } = await bridge()
    const [blocked, fine, file] = [join(scratch, 'blocked'), join(scratch, 'fine'), join(scratch, 'a-file')]
    // A folder with something in it at the place of the Limits file: no system renames a file over it.
    mkdirSync(join(blocked, LIMITS_FILE), { recursive: true })
    writeFileSync(join(blocked, LIMITS_FILE, 'in-the-way.txt'), 'x')
    mkdirSync(fine)
    writeFileSync(file, 'not a folder')
    expect(writeLimits([blocked, join(scratch, 'never-was'), file, fine], '{"five_hour":{"used_percentage":12}}')).toBe(1)
    expect(readdirSync(blocked)).toEqual([LIMITS_FILE])
    expect(readdirSync(join(blocked, LIMITS_FILE))).toEqual(['in-the-way.txt'])
    expect(readdirSync(fine)).toEqual([LIMITS_FILE])
    expect(readFileSync(join(fine, LIMITS_FILE), 'utf8')).toBe('{"five_hour":{"used_percentage":12}}\n')
    expect(readdirSync(scratch).sort()).toEqual(['a-file', 'blocked', 'fine'])
  })

  // worfy-perf ticket 12: the status line updates up to about three times a second while Claude Code streams, and
  // each write woke worfy's watcher of the file.
  it('does not write the file again when it already holds the same Limits, and still counts the folder', async () => {
    const { LIMITS_FILE, writeLimits } = await bridge()
    const file = join(scratch, LIMITS_FILE)
    writeFileSync(file, '{"five_hour":{"used_percentage":12}}\n')
    const old = new Date(Date.now() - 60_000)
    utimesSync(file, old, old)
    const before = statSync(file)
    expect(writeLimits([scratch], '{"five_hour":{"used_percentage":12}}')).toBe(1)
    const after = statSync(file)
    expect([after.mtimeMs, after.ino]).toEqual([before.mtimeMs, before.ino])
    expect(readdirSync(scratch)).toEqual([LIMITS_FILE])
  })

  it('writes at most once in 5 s: ten new Limits within 5 s give one write, the next one after 5 s is written', async () => {
    const { LIMITS_FILE, WRITE_EVERY_MS, writeLimits } = await bridge()
    expect(WRITE_EVERY_MS).toBe(5_000)
    const file = join(scratch, LIMITS_FILE)
    const limits = (n: number) => `{"five_hour":{"used_percentage":${n}}}`
    const start = Date.now()
    let writes = 0
    let seen = ''
    for (let n = 0; n < 10; n += 1) {
      // Each update counts the folder: the entry statusline-bridge.sh must not fall back to jq and write it after all.
      expect(writeLimits([scratch], limits(n), start + n * 450)).toBe(1)
      const now = existsSync(file) ? `${statSync(file).mtimeMs}:${readFileSync(file, 'utf8')}` : ''
      if (now !== seen) writes += 1
      seen = now
    }
    expect(writes).toBe(1)
    expect(readFileSync(file, 'utf8')).toBe(`${limits(0)}\n`)
    expect(writeLimits([scratch], limits(10), statSync(file).mtimeMs + WRITE_EVERY_MS + 1)).toBe(1)
    expect(readFileSync(file, 'utf8')).toBe(`${limits(10)}\n`)
    expect(readdirSync(scratch)).toEqual([LIMITS_FILE])
  })

  it('run as the entry asks (--worfy-limits-only) on the same Limits: prints written and leaves the file as it was', () => {
    const status = JSON.stringify(STATUS)
    expect(spawnSync(scriptNode(), [MJS, '--worfy-limits-only'], { input: status, encoding: 'utf8', timeout: SPAWN_TIMEOUT_MS, env: { PATH: process.env.PATH ?? '', HOME: scratch, USERPROFILE: scratch, WORFY_DATA_DIR: scratch } }).stdout).toBe('written\n')
    const file = join(scratch, 'statusline-limits.json')
    const old = new Date(Date.now() - 60_000)
    utimesSync(file, old, old)
    const before = statSync(file).mtimeMs
    const again = spawnSync(scriptNode(), [MJS, '--worfy-limits-only'], { input: status, encoding: 'utf8', timeout: SPAWN_TIMEOUT_MS, env: { PATH: process.env.PATH ?? '', HOME: scratch, USERPROFILE: scratch, WORFY_DATA_DIR: scratch } })
    expect([again.status, again.stdout]).toEqual([0, 'written\n'])
    expect(statSync(file).mtimeMs).toBe(before)
  })
})

describe('statusline-bridge.mjs: folders and shell by platform', () => {
  it('on Windows writes to %APPDATA%\\worfy and %APPDATA%\\worfy-dev, as dataRoot() names them', async () => {
    const { limitsFolders } = await bridge()
    const appData = 'C:\\Users\\someone\\AppData\\Roaming'
    expect(limitsFolders({ APPDATA: appData }, 'win32')).toEqual([dataRoot({ APPDATA: appData }, 'packaged', 'win32'), dataRoot({ APPDATA: appData }, 'dev', 'win32')])
    expect(limitsFolders({ APPDATA: appData }, 'win32')).toEqual(['C:\\Users\\someone\\AppData\\Roaming\\worfy', 'C:\\Users\\someone\\AppData\\Roaming\\worfy-dev'])
    expect(limitsFolders({ USERPROFILE: 'C:\\Users\\someone' }, 'win32')).toEqual(['C:\\Users\\someone\\AppData\\Roaming\\worfy', 'C:\\Users\\someone\\AppData\\Roaming\\worfy-dev'])
    expect(limitsFolders({ APPDATA: 'Roaming' }, 'win32', 'C:\\Users\\user')).toEqual(['C:\\Users\\user\\AppData\\Roaming\\worfy', 'C:\\Users\\user\\AppData\\Roaming\\worfy-dev'])
    expect(limitsFolders({ APPDATA: appData, WORFY_DATA_DIR: 'D:\\data' }, 'win32')).toEqual(['D:\\data'])
  })

  it('takes APPDATA by the same rule as dataRoot(), so the Limits land where worfy reads them', async () => {
    const { limitsFolders } = await bridge()
    for (const APPDATA of ['C:\\Users\\someone\\AppData\\Roaming', 'C:/Users/someone/AppData/Roaming', '\\\\srv\\share\\roaming', '//srv/share/roaming', '/x', '\\x', 'C:x', 'Roaming', '']) {
      const env = { APPDATA, USERPROFILE: homedir() }
      expect(limitsFolders(env, 'win32', homedir()), APPDATA).toEqual([dataRoot(env, 'packaged', 'win32'), dataRoot(env, 'dev', 'win32')])
    }
  })

  it('on macOS and Linux writes to ~/Library/Application Support/worfy and worfy-dev', async () => {
    const { limitsFolders } = await bridge()
    for (const platform of ['darwin', 'linux'] as const) {
      expect(limitsFolders({}, platform, '/Users/someone')).toEqual(['/Users/someone/Library/Application Support/worfy', '/Users/someone/Library/Application Support/worfy-dev'])
    }
    if (!WINDOWS) expect(limitsFolders({}, 'darwin', homedir())).toEqual([dataRoot({}, 'packaged', 'darwin'), dataRoot({}, 'dev', 'darwin')])
  })

  it('runs the user command with sh -c on macOS and Linux, and on Windows with Git Bash, as Claude Code runs statusLine there', async () => {
    const { commandRunner } = await bridge()
    const none = (): boolean => false
    expect(commandRunner('echo hi', 'darwin', {}, none)).toEqual({ file: 'sh', args: ['-c', 'echo hi'], shell: false })
    const gitCmd = 'C:\\Program Files\\Git\\cmd'
    const bash = 'C:\\Program Files\\Git\\bin\\bash.exe'
    const has = (...files: string[]) => (path: string): boolean => files.includes(path)
    expect(commandRunner('echo hi', 'win32', { PATH: `C:\\Windows\\System32;${gitCmd}` }, has(win32.join(gitCmd, 'git.exe'), bash, 'C:\\Windows\\System32\\bash.exe'))).toEqual({ file: bash, args: ['-c', 'echo hi'], shell: false })
    for (const folder of ['mingw64', 'ucrt64']) {
      expect(commandRunner('echo hi', 'win32', { PATH: `D:\\g\\${folder}\\bin` }, has(`D:\\g\\${folder}\\bin\\git.exe`, 'D:\\g\\bin\\bash.exe'))).toMatchObject({ file: 'D:\\g\\bin\\bash.exe' })
    }
    expect(commandRunner('echo hi', 'win32', { CLAUDE_CODE_GIT_BASH_PATH: 'D:\\g\\bin\\bash.exe' }, has('D:\\g\\bin\\bash.exe'))).toMatchObject({ file: 'D:\\g\\bin\\bash.exe' })
    expect(commandRunner('echo hi', 'win32', { ProgramFiles: 'C:\\Program Files' }, has(bash))).toMatchObject({ file: bash })
    const x86 = 'C:\\Program Files (x86)\\Git\\bin\\bash.exe'
    expect(commandRunner('echo hi', 'win32', { 'ProgramFiles(x86)': 'C:\\Program Files (x86)' }, has(x86))).toMatchObject({ file: x86 })
    // The WSL launcher is never taken; without Git Bash the command goes to Node's default shell.
    expect(commandRunner('echo hi', 'win32', { CLAUDE_CODE_GIT_BASH_PATH: 'C:\\Windows\\System32\\bash.exe', SystemRoot: 'C:\\Windows' }, has('C:\\Windows\\System32\\bash.exe'))).toEqual({ file: 'echo hi', args: [], shell: true })
  })
})

// worfy-harness-standalone ticket 04: the bridge lives in the Harness home, so the status line keeps
// working once the app is gone. A sandbox: HOME and CLAUDE_CONFIG_DIR in the test's own folder, the
// Harness home in that Claude home, and an app folder whose Resources carry the bridge as the .app does.
describe('the bridge in the Harness home', () => {
  let claudeDir: string
  let harnessDir: string
  let appDir: string
  let resources: string
  let settingsFile: string
  const PREVIOUS = "printf 'previous line'"

  beforeEach(() => {
    claudeDir = join(home, '.claude')
    harnessDir = harnessHome({ CLAUDE_CONFIG_DIR: claudeDir }, claudeDir)
    appDir = join(scratch, 'worfy.app')
    resources = join(appDir, 'Contents', 'Resources')
    mkdirSync(claudeDir)
    mkdirSync(resources, { recursive: true })
    copyFileSync(MJS, join(resources, 'statusline-bridge.mjs'))
    copyFileSync(SH, join(resources, 'statusline-bridge.sh'))
    if (!WINDOWS) chmodSync(join(resources, 'statusline-bridge.sh'), 0o755)
    settingsFile = join(claudeDir, 'settings.json')
    writeFileSync(settingsFile, `${JSON.stringify({ theme: 'dark', statusLine: { type: 'command', command: PREVIOUS } }, null, 2)}\n`)
  })

  /** The "Set up…" action of "Limits from terminal", Confirmed, as the packaged app wires it (src/main/ipc/first-run.ts). */
  const setUp = (): Promise<ActionResult> =>
    new FirstRunActions({
      checks: () => Promise.resolve({ checks: [], checkedAt: '' }),
      confirm: () => Promise.resolve(true),
      env: () => Promise.resolve({}),
      homes: { harnessHome: harnessDir, claudeHome: claudeDir },
      installHarness: () => Promise.reject(new Error('not in this test')),
      projects: () => Promise.resolve([]),
      binDir: join(harnessDir, 'plugin', 'bin'),
      limits: () => ({ settingsFile, bridge: bridgeFile(process.platform, harnessDir), source: resources, platform: process.platform }),
    }).run('limits-bridge')

  /** The statusLine command, run as Claude Code runs it (sh -c; Git Bash on Windows), in the sandbox. */
  async function statusLine(command: string): Promise<{ status: number | null; stdout: string }> {
    const { commandRunner } = await bridge()
    const env: Record<string, string> = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home, CLAUDE_CONFIG_DIR: claudeDir, WORFY_DATA_DIR: dataDir }
    if (WINDOWS) Object.assign(env, { USERPROFILE: home, SystemRoot: process.env.SystemRoot ?? 'C:\\Windows' })
    const { file, args, shell } = commandRunner(command, process.platform, process.env, existsSync)
    const result = spawnSync(file, args, { shell, input: JSON.stringify(STATUS), encoding: 'utf8', timeout: SPAWN_TIMEOUT_MS, env })
    return { status: result.status, stdout: result.stdout }
  }

  it("after the set-up statusLine runs the bridge in the Harness home, which without the app folder prints the previous command's line", async () => {
    expect(await setUp()).toMatchObject({ outcome: 'done', message: null })
    const bridgeInHome = bridgeFile(process.platform, harnessDir)
    const command = statusLineCommandOf(readFileSync(settingsFile, 'utf8')) ?? ''
    expect(command).toBe(withBridge(process.platform, bridgeInHome, PREVIOUS))
    expect(bridgeOf(command)?.bridge.replaceAll('\\', '/')).toBe(bridgeInHome.replaceAll('\\', '/'))
    expect(readdirSync(harnessDir).sort()).toEqual(['statusline-bridge.mjs', 'statusline-bridge.sh'])

    removeTestTree(appDir)
    expect(existsSync(resources)).toBe(false)
    expect(await statusLine(command)).toEqual({ status: 0, stdout: 'previous line' })
  })

  it('a second set-up finds the bridge in the Harness home in place: settings.json stays, a stale copy is brought up to the app', async () => {
    await setUp()
    const written = readFileSync(settingsFile, 'utf8')
    writeFileSync(join(harnessDir, 'statusline-bridge.mjs'), '// the bridge of an older build\n')
    expect(await setUp()).toMatchObject({ outcome: 'done', message: 'The status line already runs the bridge in the Harness home' })
    expect(readFileSync(settingsFile, 'utf8')).toBe(written)
    expect(readFileSync(join(harnessDir, 'statusline-bridge.mjs'), 'utf8')).toBe(readFileSync(MJS, 'utf8'))
  })
})
