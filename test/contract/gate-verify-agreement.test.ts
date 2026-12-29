// Which green verdict is about the worktree as it is now is decided twice: by harness/bin/verify, and by the app for its
// badges (GateReader, src/main/gate/state.ts), which must not wait for git and so counts the fingerprint of the worktree
// itself (src/main/gate/fingerprint.ts). Here a real run of the Gate leaves the files, and both read them over one
// worktree: the app shows green exactly when bin/verify answers green and current (worfy-polish ticket 259).
import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GateReader, listWorktrees } from '../../src/main/gate/state'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

const HARNESS = join(import.meta.dirname, '..', '..', 'harness')
/** A Gate run, bin/verify and git, each a process of its own: over 5 seconds on a busy Windows machine. */
const LIMIT = ms(60_000)

let base: string
let home: string
let repo: string
let env: NodeJS.ProcessEnv

const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', ...args], { cwd: repo, env, encoding: 'utf8' })
const inRepo = (name: string) => join(repo, name)
const gate = () => expect(execFileSync(scriptNode(), [join(HARNESS, 'hooks', 'gate.mjs'), 'fast'], { cwd: repo, env, input: '', encoding: 'utf8' })).toContain('[gate] green (fast)')

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-gate-verify-')))
  home = join(base, 'claude')
  repo = join(base, 'repo')
  const state = join(home, 'gate', 'state')
  mkdirSync(state, { recursive: true })
  mkdirSync(repo)
  env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:GIT_|CLAUDE_|HARNESS_HOME$|GATE_|EVAL_)/u.test(key))),
    HOME: base,
    USERPROFILE: base,
    CLAUDE_GATE_STATE: state,
    CLAUDE_GATE_CONFIG: join(home, 'gate', 'config.json'),
    GATE_SCOPE: 'all',
  }
  // `pm: true` runs "true run check", which passes.
  writeFileSync(join(home, 'gate', 'config.json'), JSON.stringify({ repos: [{ key: 'demo', match: repo, pm: 'true', root: { fast: ['check'] }, workspace: {} }] }))
  writeFileSync(inRepo('package.json'), JSON.stringify({ name: 'fixture', scripts: { check: 'true' } }))
  writeFileSync(inRepo('тест a.txt'), 'one\n')
  writeFileSync(inRepo('image.bin'), Buffer.from([0, 1, 2, 255]))
  writeFileSync(inRepo('.gitignore'), 'ignored/\n')
  git('init', '-q')
  git('add', '.')
  git('commit', '-q', '-m', 'init')
  // What the fingerprint is made of: edits in the index and out of it, a binary one, and untracked files.
  writeFileSync(inRepo('тест a.txt'), 'two\n')
  git('add', '.')
  appendFileSync(inRepo('тест a.txt'), 'three\n')
  writeFileSync(inRepo('image.bin'), Buffer.from([0, 9, 9, 254]))
  mkdirSync(inRepo('новая папка'))
  writeFileSync(join(repo, 'новая папка', 'b c.txt'), 'x'.repeat(200_000))
  if (process.platform !== 'win32') symlinkSync('no-such-target', inRepo('dangling'))
  gate()
})
afterEach(() => {
  vi.unstubAllEnvs()
  return removeTestTree(base)
})

/** What bin/verify answers, and whether the app shows green. */
async function both(): Promise<{ verify: string; app: boolean }> {
  const run = spawnSync(scriptNode(), [join(HARNESS, 'bin', 'verify'), '--json', '-C', repo], { env, encoding: 'utf8' })
  const { outcome, current } = JSON.parse(run.stdout) as { outcome: string; current: boolean }
  const [worktree] = await new GateReader({ home }).read(repo, await listWorktrees(repo))
  return { verify: current ? `${outcome}, current` : outcome, app: worktree!.gate.outcome === 'green' }
}
const stateFile = (kind: string) => {
  const state = join(home, 'gate', 'state')
  return join(state, readdirSync(state).find((name) => name.startsWith(`${kind}-`))!)
}
const rewrite = (file: string, change: (value: Record<string, unknown>) => void) => {
  const value = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
  change(value)
  writeFileSync(file, JSON.stringify(value))
}
/** Every file of .git with its size and time: the app writes nothing there. */
const gitFiles = () =>
  readdirSync(inRepo('.git'), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .map((path) => `${path} ${statSync(path).size} ${statSync(path).mtimeMs}`)
    .sort()

describe('the app shows green exactly when bin/verify answers green and current', () => {
  it('after a green run, also when a file was touched with no change of content; the app leaves .git alone', { timeout: LIMIT }, async () => {
    const later = new Date(Date.now() + 5_000)
    utimesSync(inRepo('package.json'), later, later)
    const before = gitFiles()
    const [worktree] = await new GateReader({ home }).read(repo, await listWorktrees(repo))
    expect(worktree!.gate.outcome).toBe('green')
    expect(gitFiles()).toEqual(before)
    expect(await both()).toEqual({ verify: 'green, current', app: true })
  })

  it.each<[string, string, () => void]>([
    ['an edit of a tracked file', 'stale', () => appendFileSync(inRepo('package.json'), '\n')],
    ['an edit of a binary file', 'stale', () => writeFileSync(inRepo('image.bin'), Buffer.from([0, 9, 9, 253]))],
    ['an edit of an untracked file', 'stale', () => appendFileSync(join(repo, 'новая папка', 'b c.txt'), 'y')],
    ['a new empty file', 'stale', () => writeFileSync(inRepo('new.txt'), '')],
    ['a removed file', 'stale', () => renameSync(inRepo('package.json'), join(base, 'package.json'))],
    ['a commit that changes no file', 'stale', () => void git('commit', '-q', '--allow-empty', '-m', 'another')],
    ['a file git ignores', 'green, current', () => (mkdirSync(inRepo('ignored')), writeFileSync(join(repo, 'ignored', 'x'), 'x'))],
    ['a diff program in the git config', 'green, current', () => void git('config', 'diff.external', 'echo')],
    [
      'a text conversion in the git config',
      'green, current',
      () => {
        writeFileSync(join(repo, '.git', 'info', 'attributes'), '*.txt diff=upper\n')
        git('config', 'diff.upper.textconv', 'sed s/t/T/')
      },
    ],
    // As when worfy is started from a git hook: the worktree asked about is not the one these name.
    ['git variables of another repository in the environment', 'green, current', () => (vi.stubEnv('GIT_DIR', join(base, 'elsewhere')), vi.stubEnv('GIT_INDEX_FILE', join(base, 'index')))],
    ['a run that began and wrote no verdict', 'interrupted', () => rewrite(stateFile('started'), (started) => Object.assign(started, { run: '1-0000000a', at: '2999-01-01T00:00:00Z' }))],
    ['a start marker of an earlier run', 'green', () => rewrite(stateFile('started'), (started) => Object.assign(started, { run: '1-0000000a', at: '2000-01-01T00:00:00Z' }))],
    ['no start marker', 'green', () => renameSync(stateFile('started'), join(base, 'started'))],
    ['no verdict file', 'interrupted', () => renameSync(stateFile('verdict'), join(base, 'verdict'))],
    [
      'a verdict file of an older gate, which wrote no start marker',
      'stale',
      () => {
        rewrite(stateFile('verdict'), (verdict) => (delete verdict.run, delete verdict.tree))
        renameSync(stateFile('started'), join(base, 'started'))
      },
    ],
    ['a red `full` on this commit before the green run', 'red, current', () => writeFileSync(join(home, 'gate', 'state', `red-demo-${/verdict-(.*)\.json$/u.exec(stateFile('verdict'))![1]!}`), `2026-01-01T00:00:00Z full ${git('rev-parse', 'HEAD')}`)],
    ['a verdict without a fingerprint', 'stale', () => rewrite(stateFile('verdict'), (verdict) => (verdict.tree = null))],
  ])('after %s bin/verify answers «%s», and so does the app', { timeout: LIMIT }, async (_what, answer, change) => {
    change()
    expect(await both()).toEqual({ verify: answer, app: answer === 'green, current' })
  })

  it('copies looked for by the git config, and the time alone of the copied file changed: green in both', { timeout: LIMIT }, async () => {
    git('config', 'diff.renames', 'copies')
    writeFileSync(inRepo('copy.json'), readFileSync(inRepo('package.json')))
    git('add', 'copy.json')
    gate()
    const later = new Date(Date.now() + 5_000)
    utimesSync(inRepo('package.json'), later, later)
    // The app first: `git diff` of bin/verify writes the new time into the index.
    const [worktree] = await new GateReader({ home }).read(repo, await listWorktrees(repo))
    expect(worktree!.gate.outcome).toBe('green')
    expect(await both()).toEqual({ verify: 'green, current', app: true })
  })

  it('a nested repository has no fingerprint: green in neither', { timeout: LIMIT }, async () => {
    mkdirSync(inRepo('lib'))
    execFileSync('git', ['init', '-q'], { cwd: inRepo('lib'), env })
    writeFileSync(join(repo, 'lib', 'x.js'), 'one\n')
    gate()
    expect(await both()).toEqual({ verify: 'stale', app: false })
  })
})
