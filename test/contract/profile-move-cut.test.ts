// A move of the workflow files cut off inside one of its git commands (worfy-polish ticket 505): the real
// harness/bin/profile-set --move over real git repositories, with a git in between (EVAL_GIT) that runs one named
// command in part. worfy's quit sends SIGTERM to the process group of profile-set, as killRunningHarnessScripts does:
// git dies, profile-set goes on and must not take the move back by what it remembers. Its marker stays, the answer says
// the move was interrupted, and the next move puts both sides back by what git and the disk say. A git that fails by
// itself with a part of the work done is put back at once, and "rolled back" is said only of two whole sides. No path
// writes over or deletes a file somebody else wrote. Every repository and home is temporary; the signal goes to the
// process group this file started, by its pid.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NODE } from '../harness-node'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

const SET = join(process.cwd(), 'harness', 'bin', 'profile-set')
const FILES = ['.scratch/epic-a/issues/01-one.md', '.scratch/epic-a/issues/02-two.md', '.scratch/epic-a/spec.md', 'HANDOFF.md', 'docs/adr/0001-a.md']
const [ONE, TWO] = FILES as [string, string]
const textOf = (file: string): string => `# ${file}\n`

let scratch: string
let harnessHome: string
let repo: string
let workflow: string
let cuts: string
let marker: string
let children: number[]
let staleMs: string | undefined

const plainEnv = (): NodeJS.ProcessEnv => Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', ...args], { cwd, env: plainEnv(), encoding: 'utf8' })
}
function env(): NodeJS.ProcessEnv {
  const home = join(scratch, 'home')
  const own: NodeJS.ProcessEnv = {
    ...plainEnv(),
    HOME: home,
    USERPROFILE: home,
    HARNESS_HOME: harnessHome,
    PROFILE_SET_GH: join(scratch, 'gh.mjs'),
    GH_TOKEN: 'invalid',
    EVAL_GIT: join(scratch, 'git-stand-in.sh'),
    CUTS: cuts,
    PROFILE_SET_LOCK_STALE_MS: staleMs,
  }
  for (const key of ['CLAUDE_GATE_CONFIG', 'CLAUDE_PROFILES_DIR', 'EVAL_HARNESS_HOME', 'ELECTRON_RUN_AS_NODE', 'GITHUB_TOKEN', 'PROFILE_SET_MOVE_FAIL_AT', 'PROFILE_SET_MOVE_KILL_AT']) delete own[key]
  return own
}

// The git of the move. The first call of a command named by a file `<command>.<folder>` of CUTS runs that file in its
// place: `real` is the command itself, `cut` waits for the signal of the test; every other call is the real git.
// `cut` execs: a sleep forked while the signal goes to the group misses it, and holds the output open for its 60 s.
const STAND_IN = `#!/bin/sh
real() { git "$@"; }
cut() { : >"$CUTS/ready"; exec sleep 60; }
verb=
for arg in "$@"; do
  case "$arg" in
    init | add | commit | rm | reset | checkout | checkout-index | update-index | update-ref | rev-parse) verb="$arg"; break ;;
  esac
done
plan="$CUTS/$verb.\${2##*/}"
if [ -f "$plan" ]; then
  mv "$plan" "$plan.done"
  . "$plan.done"
  exit
fi
exec git "$@"
`

/** The next `command` of git in the folder named `side` runs this shell text instead. */
const plan = (command: string, side: 'demo' | 'workflow', text: string): void => writeFileSync(join(cuts, `${command}.${side}`), `${text}\n`)
const sh = (path: string): string => `'${path}'`

interface Read {
  fingerprint: string
  interrupted?: boolean
  fields: { mode: string }
}
const read = (): Read => JSON.parse(spawnSync(NODE, [SET, '-C', repo, '--field', 'mode', '--field', 'workflow.folder', '--read'], { env: env(), encoding: 'utf8' }).stdout) as Read

interface Answer {
  code: number | null
  said: string
  leftover: string[]
  interrupted: boolean
  recovered: string | null | undefined
}
/** One `--move`; while a cut waits, its process group gets SIGTERM, once. */
async function move(to: 'full' | 'silent', signal: NodeJS.Signals = 'SIGTERM'): Promise<Answer> {
  const child = spawn(NODE, [SET, '-C', repo, '--expect', read().fingerprint, '--move', to], { env: env(), detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
  const pid = child.pid!
  children.push(pid)
  let stdout = ''
  child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()))
  child.stderr.on('data', () => undefined)
  const ready = join(cuts, 'ready')
  const watch = setInterval(() => {
    if (!existsSync(ready)) return
    rmSync(ready)
    process.kill(-pid, signal)
  }, 5)
  const code = await new Promise<number | null>((done) => child.on('close', done))
  clearInterval(watch)
  const json = (stdout === '' ? {} : JSON.parse(stdout)) as { errors?: { message: string }[]; leftover?: string[]; interrupted?: boolean; moved?: { recovered: string | null } }
  return { code, said: (json.errors ?? []).map((error) => error.message).join('; '), leftover: json.leftover ?? [], interrupted: json.interrupted === true, recovered: json.moved?.recovered }
}

const at = (root: string, file: string): string => join(root, ...file.split('/'))
const has = (root: string): boolean[] => FILES.map((file) => existsSync(at(root, file)))
const ALL = FILES.map(() => true)
const NONE = FILES.map(() => false)
const status = (root: string): string => git(root, 'status', '--porcelain', '--untracked-files=all')
const head = (root: string): string => git(root, 'rev-parse', 'HEAD').trim()
const count = (root: string): number => Number(git(root, 'rev-list', '--count', 'HEAD').trim())
/** Every file stands on the side `root` with its own text, git has them there, and nothing is left to commit. */
function whole(root: string): void {
  expect(FILES.map((file) => (existsSync(at(root, file)) ? readFileSync(at(root, file), 'utf8') : null))).toEqual(FILES.map(textOf))
  expect(git(root, 'ls-files', '--', '.scratch', 'HANDOFF.md', 'docs/adr').trim().split('\n').sort()).toEqual([...FILES].sort())
  expect(status(root)).toBe('')
}
/** The move is marked as interrupted, the answer says so, and nothing claims a rollback. */
function interrupted(answer: Answer): void {
  expect(answer.code).toBe(1)
  expect(answer.interrupted).toBe(true)
  expect(answer.said).toContain('the move was interrupted')
  expect(answer.said).not.toContain('rolled back')
  expect(existsSync(marker)).toBe(true)
  expect(read().interrupted).toBe(true)
}
/** The next move puts the cut one back and moves: one commit more on each side than before the cut, and nothing twice. */
async function nextMoves(to: 'full' | 'silent', before: { repo: number; workflow: number }): Promise<void> {
  const answer = await move(to)
  expect(answer).toMatchObject({ code: 0, recovered: 'rolled-back' })
  expect(existsSync(marker)).toBe(false)
  const [came, left] = to === 'full' ? [repo, workflow] : [workflow, repo]
  whole(came)
  expect(has(left)).toEqual(NONE)
  expect(status(left)).toBe('')
  expect({ repo: count(repo), workflow: count(workflow) }).toEqual({ repo: before.repo + 1, workflow: before.workflow + 1 })
  expect(readFileSync(join(repo, 'src', 'a.txt'), 'utf8')).toBe('code\n')
}

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-move-cut-')))
  harnessHome = join(scratch, 'hh')
  repo = join(scratch, 'demo')
  workflow = join(harnessHome, 'projects', 'demo', 'workflow')
  cuts = join(scratch, 'cuts')
  marker = join(harnessHome, 'projects', 'demo', '.move-in-progress.json')
  children = []
  staleMs = undefined
  for (const dir of [join(scratch, 'home'), cuts, join(harnessHome, 'gate'), join(harnessHome, 'projects', 'demo'), join(repo, 'src')]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(scratch, 'gh.mjs'), 'process.stdout.write("[]")\n')
  writeFileSync(join(scratch, 'git-stand-in.sh'), STAND_IN)
  chmodSync(join(scratch, 'git-stand-in.sh'), 0o755)
  writeFileSync(join(harnessHome, 'gate', 'config.json'), JSON.stringify({ repos: [{ key: 'demo', match: repo, profile: 'demo' }] }))
  writeFileSync(join(repo, 'src', 'a.txt'), 'code\n')
  git(repo, 'init', '-q')
})

/** The Project in `mode`, its workflow files committed on that side. */
function start(mode: 'full' | 'silent'): { repo: number; workflow: number } {
  const side = mode === 'full' ? repo : workflow
  for (const file of FILES) {
    mkdirSync(dirname(at(side, file)), { recursive: true })
    writeFileSync(at(side, file), textOf(file))
  }
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'init')
  if (mode === 'silent') {
    git(workflow, 'init', '-q')
    git(workflow, 'add', '-A')
    git(workflow, 'commit', '-q', '-m', 'init')
  }
  writeFileSync(
    join(harnessHome, 'projects', 'demo', 'profile.json'),
    JSON.stringify({ schema: 2, name: 'demo', mode, tickets: { root: '.scratch' }, workflow: { folder: mode === 'silent' ? workflow : null }, docs: { adr_dir: 'docs/adr', handoff: { path: 'HANDOFF.md' } } }),
  )
  return { repo: 1, workflow: mode === 'silent' ? 1 : 0 }
}

afterEach(() => {
  for (const pid of children) {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {
      // The group has ended.
    }
  }
  removeTestTree(scratch)
})

// A process group and a shell script as git: neither is there on Windows, where the quit ends the whole tree at once.
describe.skipIf(process.platform === 'win32')('a move cut off inside a git command', () => {
  it('SIGTERM in git rm with a part of the files deleted: the marker stays, and the next move puts them all back and moves', async () => {
    const before = start('silent')
    plan('rm', 'workflow', `rm -f ${sh(at(workflow, ONE))} ${sh(at(workflow, 'HANDOFF.md'))}; cut`)
    interrupted(await move('full'))
    // Nothing was put back or taken away in the process that was told to end.
    expect(has(workflow)).toEqual([false, true, true, false, true])
    expect(has(repo)).toEqual(ALL)
    await nextMoves('full', before)
  })

  it('SIGTERM in git rm once every file and the index entries are gone, before the commit', async () => {
    const before = start('silent')
    plan('rm', 'workflow', 'real "$@"; cut')
    interrupted(await move('full'))
    expect(has(workflow)).toEqual(NONE)
    await nextMoves('full', before)
  })

  it.each([
    ['before it was made', 'cut'],
    ['once it was made', 'real "$@"; cut'],
  ])('SIGTERM in the commit of the side they came to, %s', async (_when, text) => {
    const before = start('silent')
    plan('commit', 'demo', text)
    interrupted(await move('full'))
    expect(has(repo)).toEqual(ALL)
    whole(workflow)
    await nextMoves('full', before)
  })

  it.each([
    ['before it was made', 'cut'],
    ['once it was made', 'real "$@"; cut'],
  ])('SIGTERM in the commit of the side they left, %s', async (_when, text) => {
    const before = start('silent')
    plan('commit', 'workflow', text)
    interrupted(await move('full'))
    expect(has(repo)).toEqual(ALL)
    await nextMoves('full', before)
  })

  it.each([
    ['with nothing taken', 'cut'],
    ['with every copy taken', 'real "$@"; cut'],
  ])('SIGTERM in git add, %s, into a repository and into a Workflow folder the move made', async (_when, text) => {
    let before = start('silent')
    plan('add', 'demo', text)
    interrupted(await move('full'))
    whole(workflow)
    await nextMoves('full', before)
    before = { repo: count(repo), workflow: count(workflow) }
    plan('add', 'workflow', text)
    interrupted(await move('silent'))
    whole(repo)
    await nextMoves('silent', before)
  })

  it('a git that a shell reports as ended by a signal (128 + 15) is cut off too', async () => {
    const before = start('silent')
    plan('rm', 'workflow', `rm -f ${sh(at(workflow, ONE))}; exit 143`)
    interrupted(await move('full'))
    await nextMoves('full', before)
  })

  it('SIGTERM in git init of the Workflow folder, with half a repository there', async () => {
    const before = start('full')
    plan('init', 'workflow', `mkdir -p ${sh(join(workflow, '.git'))}; echo 'ref: refs/heads/main' >${sh(join(workflow, '.git', 'HEAD'))}; cut`)
    interrupted(await move('silent'))
    whole(repo)
    await nextMoves('silent', before)
  })

  it('SIGKILL in git rm leaves the index locked: the next move refuses and loses nothing; with the lock gone it goes on', async () => {
    const before = start('silent')
    plan('rm', 'workflow', `rm -f ${sh(at(workflow, ONE))}; : >${sh(join(workflow, '.git', 'index.lock'))}; cut`)
    const killed = await move('full', 'SIGKILL')
    expect(killed.code).toBeNull()
    expect(existsSync(marker)).toBe(true)
    // The lock of a killed writer is given up after its limit; here it is taken away at once.
    removeTestTree(join(harnessHome, 'projects', 'demo', '.profile-set.lock'))
    const refused = await move('full')
    expect(refused).toMatchObject({ code: 1 })
    expect(refused.said).toContain('index.lock')
    expect(refused.said).not.toContain('rolled back')
    expect(existsSync(marker)).toBe(true)
    expect(has(repo)).toEqual(ALL)
    rmSync(join(workflow, '.git', 'index.lock'))
    await nextMoves('full', before)
  })

  it('the rollback of the next move cut off too, at each of its writes: the one after it ends it', async () => {
    const before = start('silent')
    plan('commit', 'workflow', 'real "$@"; cut')
    interrupted(await move('full'))
    for (const [command, side, text] of [
      ['update-ref', 'workflow', 'real "$@"; cut'],
      ['update-index', 'workflow', 'cut'],
      ['checkout-index', 'workflow', `mkdir -p ${sh(dirname(at(workflow, ONE)))}; echo ${sh(textOf(ONE).trimEnd())} >${sh(at(workflow, ONE))}; cut`],
      ['update-ref', 'demo', 'real "$@"; cut'],
      ['update-index', 'demo', 'real "$@"; cut'],
    ] as const) {
      plan(command, side, text)
      interrupted(await move('full'))
      expect(existsSync(join(cuts, `${command}.${side}.done`))).toBe(true)
      rmSync(join(cuts, `${command}.${side}.done`))
      // Every file stands whole on one side at least.
      expect(FILES.filter((file) => ![repo, workflow].some((root) => existsSync(at(root, file)) && readFileSync(at(root, file), 'utf8') === textOf(file)))).toEqual([])
    }
    await nextMoves('full', before)
  })
})

describe.skipIf(process.platform === 'win32')('a git that fails by itself with a part of the work done', () => {
  it.each([
    ['a part of the files', () => `rm -f ${sh(at(workflow, ONE))} ${sh(at(workflow, 'HANDOFF.md'))}; echo 'fatal: disk' >&2; exit 1`],
    ['every file, and could not write its index', () => `rm -f ${FILES.map((file) => sh(at(workflow, file))).join(' ')}; exit 128`],
    ['every file and entry', () => 'real "$@"; exit 1'],
  ])('git rm that deleted %s and failed: both sides are whole again at once, and only then it says rolled back', async (_what, text) => {
    start('silent')
    const heads = [head(repo), head(workflow)]
    plan('rm', 'workflow', text())
    const answer = await move('full')
    expect(answer).toMatchObject({ code: 1, interrupted: false, leftover: [] })
    expect(answer.said).toContain('the move was rolled back')
    whole(workflow)
    expect(has(repo)).toEqual(NONE)
    expect(status(repo)).toBe('')
    expect([head(repo), head(workflow)]).toEqual(heads)
    expect(existsSync(marker)).toBe(false)
  })

  it.each(['demo', 'workflow'] as const)('a commit in %s that was made and still failed is taken back', async (side) => {
    start('silent')
    const heads = [head(repo), head(workflow)]
    plan('commit', side, 'real "$@"; exit 1')
    expect((await move('full')).said).toContain('the move was rolled back')
    whole(workflow)
    expect(has(repo)).toEqual(NONE)
    expect([head(repo), head(workflow)]).toEqual(heads)
    expect(existsSync(marker)).toBe(false)
  })

  it('a file written over in the meantime is kept, nothing says rolled back, and the copies stay', async () => {
    start('silent')
    plan('rm', 'workflow', `rm -f ${sh(at(workflow, ONE))}; mkdir -p ${sh(at(workflow, ONE))}; echo mine >${sh(join(at(workflow, ONE), 'note.md'))}; exit 1`)
    const answer = await move('full')
    expect(answer.code).toBe(1)
    expect(answer.said).toContain('could not be put back')
    expect(answer.said).toContain(ONE)
    expect(answer.said).not.toContain('rolled back')
    expect(answer.leftover).not.toEqual([])
    expect(readFileSync(join(at(workflow, ONE), 'note.md'), 'utf8')).toBe('mine\n')
    expect(has(repo)).toEqual(ALL)
    expect(existsSync(marker)).toBe(true)
  })

  it('a Ticket edited, and a file of the code edited, while git add ran: the move goes back around both edits', async () => {
    start('silent')
    plan('add', 'demo', `echo edited >>${sh(at(workflow, ONE))}; echo more >>${sh(join(repo, 'src', 'a.txt'))}; real "$@"`)
    const answer = await move('full')
    expect(answer.said).toContain('the move was rolled back')
    expect(readFileSync(at(workflow, ONE), 'utf8')).toBe(`${textOf(ONE)}edited\n`)
    expect(readFileSync(join(repo, 'src', 'a.txt'), 'utf8')).toBe('code\nmore\n')
    expect(has(workflow)).toEqual(ALL)
    expect(has(repo)).toEqual(NONE)
    expect(existsSync(marker)).toBe(false)
  })

  it('a Ticket edited and committed while the files were copied is not deleted for its older copy', async () => {
    start('silent')
    const id = '-c user.name=t -c user.email=t@t -c commit.gpgsign=false'
    plan('add', 'demo', `echo newer >>${sh(at(workflow, ONE))}; git -C ${sh(workflow)} ${id} commit -q -am newer; real "$@"`)
    const answer = await move('full')
    expect(answer.code).toBe(1)
    expect(readFileSync(at(workflow, ONE), 'utf8')).toBe(`${textOf(ONE)}newer\n`)
    expect(has(workflow)).toEqual(ALL)
    expect(status(workflow)).toBe('')
    expect(git(workflow, 'log', '-1', '--format=%s').trim()).toBe('newer')
    expect(has(repo)).toEqual(NONE)
  })

  it('a git that does not say where a branch stands is not read as a branch without a commit', async () => {
    start('silent')
    const heads = [head(repo), head(workflow)]
    for (const side of ['demo', 'workflow'] as const) {
      // Only the question where the branch stands; any other one is the real git's, and the plan stays.
      plan('rev-parse', side, `case " $* " in *" HEAD "*) : >"$CUTS/asked.${side}"; exit 128 ;; esac; mv "$plan.done" "$plan"; real "$@"`)
      plan('commit', 'demo', 'real "$@"; exit 1')
      const answer = await move('full')
      expect(existsSync(join(cuts, `asked.${side}`))).toBe(true)
      expect(answer).toMatchObject({ code: 1, interrupted: false })
      expect(answer.said).toContain('nothing was moved')
      expect([head(repo), head(workflow)]).toEqual(heads)
      expect(has(repo)).toEqual(NONE)
      expect(existsSync(marker)).toBe(false)
      whole(workflow)
      rmSync(join(cuts, 'commit.demo'))
    }
  })
})

describe.skipIf(process.platform === 'win32')('somebody writes while the move works or goes back, and git answers what is not so', () => {
  const id = '-c user.name=t -c user.email=t@t -c commit.gpgsign=false'

  it('a file that came to the new place after the plan is not written over, and the move goes back around it', async () => {
    start('full')
    plan('init', 'workflow', `real "$@"; echo mine >${sh(at(workflow, 'HANDOFF.md'))}`)
    const answer = await move('silent')
    expect(answer).toMatchObject({ code: 1, interrupted: false })
    expect(answer.said).toContain('the move was rolled back')
    expect(readFileSync(at(workflow, 'HANDOFF.md'), 'utf8')).toBe('mine\n')
    whole(repo)
    expect(existsSync(marker)).toBe(false)
  })

  // git rm did all of its work and failed; the rollback has looked at both sides, and then this happens.
  it.each([
    ['a file is written where a deleted one is to come back', 'update-index', 'workflow', (): string => `real "$@"; mkdir -p ${sh(dirname(at(workflow, ONE)))}; echo mine >${sh(at(workflow, ONE))}`, (): [string, string] => [at(workflow, ONE), 'mine\n']],
    ['git says it wrote the files and did not', 'checkout-index', 'workflow', (): string => 'exit 0', (): [string, string] => [at(repo, ONE), textOf(ONE)]],
    ['a copy is edited', 'update-index', 'demo', (): string => `real "$@"; echo more >>${sh(at(repo, TWO))}`, (): [string, string] => [at(repo, TWO), `${textOf(TWO)}more\n`]],
    ['git says it unstaged the copies and did not', 'update-index', 'demo', (): string => 'exit 0', (): [string, string] => [at(workflow, ONE), textOf(ONE)]],
  ] as const)('%s: nothing of it is lost, and nothing says rolled back', async (_what, command, side, text, kept) => {
    start('silent')
    plan('rm', 'workflow', 'real "$@"; exit 1')
    plan(command, side, text())
    const answer = await move('full')
    expect(answer).toMatchObject({ code: 1, interrupted: false })
    expect(answer.said).toContain('could not be put back')
    expect(answer.said).not.toContain('rolled back')
    const [file, content] = kept()
    expect(readFileSync(file!, 'utf8')).toBe(content)
    // Every Ticket still stands whole on one side.
    for (const each of FILES) expect([repo, workflow].filter((root) => existsSync(at(root, each)) && readFileSync(at(root, each), 'utf8').startsWith(textOf(each)))).not.toEqual([])
    expect(existsSync(marker)).toBe(true)
  })

  it.each([
    ['silent', 'demo', 'demo'],
    ['full', 'workflow', 'workflow'],
  ] as const)('a commit made by somebody from %s mode right before the commit of the move is taken back stays', async (mode, side, plannedAt) => {
    start(mode)
    const folder = side === 'demo' ? repo : workflow
    plan('commit', plannedAt, 'real "$@"; exit 1')
    plan('update-ref', plannedAt, `git -C ${sh(folder)} ${id} commit -q --allow-empty -m theirs; real "$@"`)
    const answer = await move(mode === 'full' ? 'silent' : 'full')
    expect(answer.said).toContain('could not be put back')
    expect(git(folder, 'log', '-1', '--format=%s').trim()).toBe('theirs')
    expect(has(repo).every(Boolean) && has(workflow).every(Boolean)).toBe(true)
    expect(existsSync(marker)).toBe(true)
  })

  it('a commit made by somebody on the side the files left, right before the commit of the move is taken back, stays', async () => {
    start('full')
    plan('commit', 'demo', 'real "$@"; exit 1')
    plan('update-ref', 'demo', `git -C ${sh(repo)} ${id} commit -q --allow-empty -m theirs; real "$@"`)
    const answer = await move('silent')
    expect(answer.said).toContain('could not be put back')
    expect(git(repo, 'log', '-1', '--format=%s').trim()).toBe('theirs')
    expect(has(workflow).every(Boolean)).toBe(true)
    expect(existsSync(marker)).toBe(true)
  })

  it('a repository the move made stays when a commit came into it while the copies went', async () => {
    start('full')
    plan('commit', 'workflow', 'real "$@"; exit 1')
    plan('update-index', 'workflow', `real "$@"; git -C ${sh(workflow)} ${id} commit -q --allow-empty -m theirs`)
    const answer = await move('silent')
    expect(answer.said).toContain('has commits since')
    expect(git(workflow, 'log', '-1', '--format=%s').trim()).toBe('theirs')
    whole(repo)
  })
})

describe.skipIf(process.platform === 'win32')("a person's work between the cut and the next move", () => {
  /** The cut in git rm: ONE and HANDOFF.md are deleted from the Workflow folder, the rest stands. */
  async function cutInRm(): Promise<{ repo: number; workflow: number }> {
    const before = start('silent')
    plan('rm', 'workflow', `rm -f ${sh(at(workflow, ONE))} ${sh(at(workflow, 'HANDOFF.md'))}; cut`)
    interrupted(await move('full'))
    return before
  }
  /** The next move refuses, names `what` and touches neither side. */
  async function refuses(what: string): Promise<void> {
    const state = (): unknown[] => [has(repo), has(workflow), status(repo), status(workflow), head(repo), head(workflow)]
    const now = state()
    const answer = await move('full')
    expect(answer.code).toBe(1)
    expect(answer.said).toContain(what)
    expect(answer.said).not.toContain('rolled back')
    expect(state()).toEqual(now)
    expect(existsSync(marker)).toBe(true)
  }

  it('an edit, a deleted file written anew, a new file and an edited copy are each kept, and once taken away by hand the next move goes on', async () => {
    const before = await cutInRm()
    for (const [file, named] of [
      [at(workflow, TWO), TWO],
      [at(workflow, ONE), ONE],
      [join(workflow, '.scratch/epic-a/issues/03-new.md'), '03-new.md'],
      [at(repo, TWO), TWO],
    ] as const) {
      const was = existsSync(file) ? readFileSync(file, 'utf8') : null
      writeFileSync(file, 'written by a person\n')
      await refuses(named)
      expect(readFileSync(file, 'utf8')).toBe('written by a person\n')
      if (was === null) rmSync(file)
      else writeFileSync(file, was)
    }
    await nextMoves('full', before)
  })

  it('a file git ignores where a folder of the deleted files stood is kept', async () => {
    const before = start('silent')
    writeFileSync(join(workflow, '.gitignore'), '/.scratch\n')
    git(workflow, 'add', '-A')
    git(workflow, 'commit', '-q', '-m', 'ignore')
    plan('rm', 'workflow', `rm -rf ${sh(join(workflow, '.scratch'))}; cut`)
    interrupted(await move('full'))
    writeFileSync(join(workflow, '.scratch'), 'written by a person\n')
    await refuses('.scratch')
    expect(readFileSync(join(workflow, '.scratch'), 'utf8')).toBe('written by a person\n')
    rmSync(join(workflow, '.scratch'))
    await nextMoves('full', { ...before, workflow: before.workflow + 1 })
  })
})

describe.skipIf(process.platform === 'win32')('the lock of a move that outlives the signal', () => {
  it('stays fresh after SIGTERM to the group: no second move starts beside the first', async () => {
    start('silent')
    // The keeper touches the lock four times in this limit.
    staleMs = '4000'
    // git add that does not end on SIGTERM.
    plan('add', 'demo', `trap '' TERM; : >"$CUTS/ready"; i=0; while [ ! -e "$CUTS/go" ] && [ $i -lt 300 ]; do sleep 0.1; i=$((i + 1)); done; real "$@"`)
    const first = move('full')
    const owner = join(harnessHome, 'projects', 'demo', '.profile-set.lock', 'owner')
    const until = async (ready: () => boolean): Promise<void> => {
      const end = Date.now() + ms(10_000)
      while (!ready()) {
        if (Date.now() > end) throw new Error('timed out')
        await new Promise((done) => setTimeout(done, 20))
      }
    }
    await until(() => existsSync(join(cuts, 'add.demo.done')) && !existsSync(join(cuts, 'ready')))
    // From a time long ago it comes back to now: the keeper is there.
    const old = new Date(Date.now() - 3_600_000)
    utimesSync(owner, old, old)
    await until(() => Date.now() - statSync(owner).mtimeMs < 1_800_000)
    writeFileSync(join(cuts, 'go'), '')
    expect((await first).code).toBe(0)
    whole(repo)
    expect(existsSync(dirname(owner))).toBe(false)
  })
})
