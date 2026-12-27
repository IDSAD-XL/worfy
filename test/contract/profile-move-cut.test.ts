// A move of the workflow files cut off inside one of its git commands (worfy-polish ticket 505): the real
// harness/bin/profile-set --move over real git repositories, with a git in between (EVAL_GIT) that runs one named
// command in part. worfy's quit sends SIGTERM to the process group of profile-set, as killRunningHarnessScripts does:
// git dies, profile-set goes on and must not take the move back by what it remembers. Its marker stays, the answer says
// the move was interrupted, and the next move puts both sides back by what git and the disk say. A git that fails by
// itself with a part of the work done is put back at once, and "rolled back" is said only of two whole sides. No path
// writes over or deletes a file somebody else wrote. Every repository and home is temporary; the signal goes to the
// process group this file started, by its pid.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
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
      expect(answer.said).toMatch(/nothing (?:was )?moved/u)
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
    expect(answer.said).toContain('the move was rolled back')
    expect(answer.said).toContain(`the git repository made in ${workflow} stays`)
    expect(existsSync(marker)).toBe(false)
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

  it('an edited copy is kept: named with what to do, and once that is done the next move goes on', async () => {
    const before = await cutInRm()
    writeFileSync(at(repo, TWO), 'written by a person\n')
    await refuses(`copies changed since the move (${TWO}): take your version of them to another place, delete them in ${repo}, then move again`)
    expect(readFileSync(at(repo, TWO), 'utf8')).toBe('written by a person\n')
    rmSync(at(repo, TWO))
    await nextMoves('full', before)
  })

  it.each([
    ['an edited Ticket', TWO],
    ['a deleted one written anew', ONE],
    ['a new one', '.scratch/epic-a/issues/03-new.md'],
  ])('%s on the side the files left: the files come back around it, and the move waits for its commit', async (_what, file) => {
    await cutInRm()
    writeFileSync(at(workflow, file), 'written by a person\n')
    const answer = await move('full')
    expect(answer).toMatchObject({ code: 1, interrupted: false, leftover: [] })
    expect(answer.said).toContain(`was rolled back first: its files are back in ${workflow}`)
    expect(answer.said).toContain('the Workflow folder has uncommitted changes')
    expect(readFileSync(at(workflow, file), 'utf8')).toBe('written by a person\n')
    expect([has(workflow), has(repo), existsSync(marker)]).toEqual([ALL, NONE, false])
    expect(status(workflow).trim().split('\n')).toHaveLength(1)
    git(workflow, 'add', '-A')
    git(workflow, 'commit', '-q', '-m', 'mine')
    expect((await move('full')).code).toBe(0)
    expect(readFileSync(at(repo, file), 'utf8')).toBe('written by a person\n')
    expect([has(repo), status(repo), status(workflow)]).toEqual([ALL, '', ''])
  })

  it('a file git ignores where a folder of the deleted files stood is kept', async () => {
    const before = start('silent')
    writeFileSync(join(workflow, '.gitignore'), '/.scratch\n')
    git(workflow, 'add', '-A')
    git(workflow, 'commit', '-q', '-m', 'ignore')
    plan('rm', 'workflow', `rm -rf ${sh(join(workflow, '.scratch'))}; cut`)
    interrupted(await move('full'))
    writeFileSync(join(workflow, '.scratch'), 'written by a person\n')
    await refuses('something else where files of the move stood (.scratch): take it to another place, then move again')
    expect(readFileSync(join(workflow, '.scratch'), 'utf8')).toBe('written by a person\n')
    rmSync(join(workflow, '.scratch'))
    await nextMoves('full', { ...before, workflow: before.workflow + 1 })
  })
})

/** The side the files leave and the one they come to, of a move to that mode, with the names the stand-in knows them by. */
interface Sides {
  from: string
  into: string
  fromName: 'demo' | 'workflow'
  intoName: 'demo' | 'workflow'
}
const sidesOf = (to: 'full' | 'silent'): Sides =>
  to === 'full' ? { from: workflow, into: repo, fromName: 'workflow', intoName: 'demo' } : { from: repo, into: workflow, fromName: 'demo', intoName: 'workflow' }
const other = (to: 'full' | 'silent'): 'full' | 'silent' => (to === 'full' ? 'silent' : 'full')
const NEW = '.scratch/epic-a/issues/03-new.md'
const BOTH = [['full'], ['silent']] as const
/** A person's git, as text for the shell of a plan. */
const theirGit = (root: string): string => `git -C ${sh(root)} -c user.name=t -c user.email=t@t -c commit.gpgsign=false`
const lastSubject = (root: string): string => git(root, 'log', '-1', '--format=%s').trim()
/** The next move goes through: every file on the other side, none here, nothing left to commit. */
async function movesNow(to: 'full' | 'silent'): Promise<void> {
  const answer = await move(to)
  expect([answer.said, answer.code]).toEqual(['', 0])
  const { from, into } = sidesOf(to)
  expect([has(from), status(from), status(into)]).toEqual([NONE, '', ''])
  expect(has(into)).toEqual(ALL)
  expect(existsSync(marker)).toBe(false)
}
/** The commands of the messages, whole, as a person copies them. */
const COMMIT = /git -C \S+ --literal-pathspecs commit .+?(?=, then move again)/u
const CHECKOUT = /git -C \S+ --literal-pathspecs checkout .+?(?=, commit them)/u
const ADD = /git -C \S+ --literal-pathspecs add .+?(?=, commit them)/u
/** More files than a message names one by one, committed in `root`. */
const MANY = Array.from({ length: 25 }, (_, i) => `.scratch/epic-a/it's ${i}.md`)
function addMany(root: string): void {
  for (const file of MANY) writeFileSync(at(root, file), textOf(file))
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'many')
}
const hasMany = (root: string): boolean => MANY.every((file) => existsSync(at(root, file)))
/** The files of the last commit in `root`. */
const committed = (root: string): string[] => git(root, 'show', '--name-only', '--no-renames', '--format=', '-z').split('\0').filter(Boolean).sort()
/** Runs the git command a message names, as the person does. */
function runNamed(said: string, command: RegExp): void {
  const found = command.exec(said)?.[0] ?? ''
  expect(found, said).not.toBe('')
  execFileSync('/bin/sh', ['-c', found.replace(/^git/u, 'git -c user.name=t -c user.email=t@t -c commit.gpgsign=false')], { env: env(), stdio: 'pipe' })
}

describe.skipIf(process.platform === 'win32').each(BOTH)('somebody works on either side while the move to %s mode runs', (to) => {
  it('a Ticket committed while gh is asked is in no list: nothing is moved, and the next move takes it too', async () => {
    start(other(to))
    const { from, into } = sidesOf(to)
    git(repo, 'remote', 'add', 'origin', join(scratch, 'nowhere.git'))
    const text = `echo new >${sh(at(from, NEW))}; ${theirGit(from)} add -A; ${theirGit(from)} commit -q -m theirs`
    const once = JSON.stringify(join(scratch, 'once'))
    writeFileSync(
      join(scratch, 'gh.mjs'),
      `import { execFileSync } from 'node:child_process'\nimport { existsSync, writeFileSync } from 'node:fs'\nif (!existsSync(${once})) {\n  writeFileSync(${once}, '')\n  execFileSync('/bin/sh', ['-c', ${JSON.stringify(text)}])\n}\nprocess.stdout.write('[]')\n`,
    )
    const answer = await move(to)
    expect(answer).toMatchObject({ code: 1, interrupted: false, leftover: [] })
    expect(answer.said).toContain('got a commit while the move was being checked: move again; nothing was moved')
    expect([has(from), existsSync(at(from, NEW)), status(from), lastSubject(from)]).toEqual([ALL, true, '', 'theirs'])
    expect(has(into)).toEqual(NONE)
    expect(existsSync(marker)).toBe(false)
    await movesNow(to)
    expect([existsSync(at(into, NEW)), existsSync(at(from, NEW))]).toEqual([true, false])
  })

  it.each([
    ['committed', (root: string): string => `${theirGit(root)} add -A </dev/null; ${theirGit(root)} commit -q -m theirs </dev/null`, ''],
    ['staged', (root: string): string => `${theirGit(root)} add -A </dev/null`, `A  ${NEW}`],
    ['only written', (): string => ':', `?? ${NEW}`],
  ] as const)('a new Ticket %s on the side the files leave while they are copied is not left behind there', async (_how, then, left) => {
    start(other(to))
    const { from, into, fromName, intoName } = sidesOf(to)
    plan('add', intoName, `echo new >${sh(at(from, NEW))}; ${then(from)}; real "$@"`)
    plan('rm', fromName, 'real "$@"')
    const answer = await move(to)
    expect(answer.code).toBe(1)
    // Seen before anything is deleted.
    expect(existsSync(join(cuts, `rm.${fromName}`))).toBe(true)
    expect(answer.said).toContain('while its files were being moved')
    expect(answer.said).toContain('the move was rolled back')
    expect([has(from), readFileSync(at(from, NEW), 'utf8'), status(from).trim()]).toEqual([ALL, 'new\n', left])
    expect(has(into)).toEqual(NONE)
  })

  it('a commit made right before git rm keeps its new Ticket, and the newer version of a moved one comes back', async () => {
    start(other(to))
    const { from, into, fromName } = sidesOf(to)
    plan('rm', fromName, `echo newer >>${sh(at(from, ONE))}; echo new >${sh(at(from, NEW))}; ${theirGit(from)} add -A </dev/null; ${theirGit(from)} commit -q -m theirs </dev/null; real "$@"`)
    const answer = await move(to)
    expect(answer.said).toContain('got a commit while its files were being moved; the move was rolled back')
    expect(readFileSync(at(from, ONE), 'utf8')).toBe(`${textOf(ONE)}newer\n`)
    expect([has(from), existsSync(at(from, NEW)), status(from), lastSubject(from)]).toEqual([ALL, true, '', 'theirs'])
    expect(has(into)).toEqual(NONE)
  })

  it('what somebody writes and stages on either side is in no commit of the move', async () => {
    start(other(to))
    const { from, into, intoName } = sidesOf(to)
    const wip = (root: string): string => `echo wip >${sh(join(root, 'wip.txt'))}; ${theirGit(root)} add wip.txt </dev/null`
    plan('add', intoName, `echo new >${sh(at(into, NEW))}; ${wip(into)}; ${wip(from)}; real "$@"`)
    expect((await move(to)).code).toBe(0)
    for (const root of [from, into]) expect(git(root, 'show', '--name-only', '--format=').trim().split('\n').sort()).toEqual([...FILES].sort())
    expect(status(from).trim()).toBe('A  wip.txt')
    expect(status(into).trim().split('\n').sort()).toEqual([`?? ${NEW}`, 'A  wip.txt'].sort())
  })

  it('a commit made right before the one of the move on the side the files left stays when that one fails', async () => {
    start(other(to))
    const { from, into, fromName } = sidesOf(to)
    plan('commit', fromName, `echo theirs >${sh(join(from, 'their.txt'))}; ${theirGit(from)} add their.txt </dev/null; ${theirGit(from)} commit -q -m theirs -- their.txt </dev/null; real "$@"; exit 1`)
    expect((await move(to)).said).toContain('the move was rolled back')
    expect([lastSubject(from), readFileSync(join(from, 'their.txt'), 'utf8'), has(from), status(from)]).toEqual(['theirs', 'theirs\n', ALL, ''])
    expect(has(into)).toEqual(NONE)
  })

  it('a commit made on the side the files come to while they are copied stays when git rm then fails', async () => {
    start(other(to))
    const { from, into, fromName, intoName } = sidesOf(to)
    plan('add', intoName, `echo theirs >${sh(join(into, 'their.txt'))}; ${theirGit(into)} add their.txt </dev/null; ${theirGit(into)} commit -q -m theirs </dev/null; real "$@"`)
    plan('rm', fromName, 'exit 1')
    const answer = await move(to)
    expect(answer.said).toContain('the move was rolled back')
    expect([lastSubject(into), readFileSync(join(into, 'their.txt'), 'utf8'), status(into)]).toEqual(['theirs', 'theirs\n', ''])
    expect(has(into)).toEqual(NONE)
    whole(from)
    expect(existsSync(marker)).toBe(false)
    await movesNow(to)
  })
})

describe.skipIf(process.platform === 'win32').each(BOTH)('a person goes on working after a cut move to %s mode', (to) => {
  /** The move cut at `command` of the side named, once it did its work. */
  async function cutAt(command: string, side: 'from' | 'into', before: (sides: Sides) => void = () => undefined): Promise<Sides> {
    start(other(to))
    const sides = sidesOf(to)
    before(sides)
    plan(command, side === 'from' ? sides.fromName : sides.intoName, 'real "$@"; cut')
    interrupted(await move(to))
    return sides
  }
  function commitWork(root: string): void {
    writeFileSync(join(root, 'work.txt'), 'work\n')
    git(root, 'add', 'work.txt')
    git(root, 'commit', '-q', '-m', 'work')
  }

  it('an edit of something else: the files come back at once, and its commit is all the next move waits for', async () => {
    const { from } = await cutAt('rm', 'from')
    writeFileSync(join(from, 'work.txt'), 'work\n')
    const answer = await move(to)
    expect(answer.said).toContain('was rolled back first')
    expect(answer.said).toContain('has uncommitted changes')
    expect([has(from), status(from).trim()]).toEqual([ALL, '?? work.txt'])
    commitWork(from)
    await movesNow(to)
    expect(readFileSync(join(from, 'work.txt'), 'utf8')).toBe('work\n')
  })

  it.each([
    ['its commit took the removal of the Tickets with it', 'rm'],
    ['its commit stands above the one of the move', 'commit'],
  ])('a commit on the side the files left, and %s: the files come back as a change to commit, with the command', async (_what, command) => {
    const { from, into } = await cutAt(command, 'from')
    commitWork(from)
    const answer = await move(to)
    expect(answer).toMatchObject({ code: 1, interrupted: false, leftover: [] })
    expect(answer.said).toContain(`the move was rolled back; ${FILES.length} files are back in ${from} as a change not committed yet`)
    expect([has(from), has(into), lastSubject(from), existsSync(marker)]).toEqual([ALL, NONE, 'work', false])
    expect(status(from).trim().split('\n').sort()).toEqual(FILES.map((file) => `A  ${file}`).sort())
    expect(answer.said).toContain('one that a person renamed or deleted there may be among them: delete it first with a plain rm')
    // Moved again before that commit: the same command, and no stash, after which the move would go on without the files.
    const again = await move(to)
    expect(again.said).toContain('has uncommitted changes, workflow files among them')
    expect(again.said).not.toContain('stash')
    expect(COMMIT.exec(again.said)?.[0]).toBe(COMMIT.exec(answer.said)?.[0])
    // What the person has staged of their own stays out of it.
    writeFileSync(join(from, 'wip.txt'), 'wip\n')
    git(from, 'add', 'wip.txt')
    runNamed(again.said, COMMIT)
    expect([committed(from), status(from).trim(), has(from)]).toEqual([[...FILES].sort(), 'A  wip.txt', ALL])
    git(from, 'commit', '-q', '-m', 'wip')
    await movesNow(to)
  })

  it.each([
    ['its commit took the copies with it', 'add'],
    ['its commit stands above the one of the move', 'commit'],
  ])('a commit on the side the files came to, and %s: the copies go as a change to commit, with the command', async (_what, command) => {
    const { from, into } = await cutAt(command, 'into')
    commitWork(into)
    const answer = await move(to)
    expect(answer).toMatchObject({ code: 1, interrupted: false, leftover: [] })
    expect(answer.said).toContain('the move was rolled back; ')
    expect(answer.said).toContain(`the copies are out of ${into} as a change not committed yet`)
    whole(from)
    expect([has(into), lastSubject(into), existsSync(marker)]).toEqual([NONE, 'work', false])
    const again = await move(to)
    expect(again.said).not.toContain('stash')
    expect(COMMIT.exec(again.said)?.[0]).toBe(COMMIT.exec(answer.said)?.[0])
    writeFileSync(join(into, 'wip.txt'), 'wip\n')
    git(into, 'add', 'wip.txt')
    runNamed(again.said, COMMIT)
    expect([committed(into), status(into).trim(), readFileSync(join(into, 'work.txt'), 'utf8')]).toEqual([[...FILES].sort(), 'A  wip.txt', 'work\n'])
    git(into, 'commit', '-q', '-m', 'wip')
    await movesNow(to)
  })

  it.each([
    ['from', 'rm'],
    ['into', 'add'],
  ] as const)('more files than a message names, on the side "%s": the command reads them from a list, which goes with the next move', async (side, command) => {
    const sides = await cutAt(command, side, ({ from }) => addMany(from))
    const root = sides[side]
    commitWork(root)
    const answer = await move(to)
    expect(answer.said).toContain('--pathspec-from-file=')
    writeFileSync(join(root, 'wip.txt'), 'wip\n')
    git(root, 'add', 'wip.txt')
    runNamed(answer.said, COMMIT)
    expect([committed(root), status(root).trim()]).toEqual([[...FILES, ...MANY].sort(), 'A  wip.txt'])
    git(root, 'commit', '-q', '-m', 'wip')
    await movesNow(to)
    expect([hasMany(sides.into), hasMany(sides.from)]).toEqual([true, false])
    expect(readdirSync(dirname(marker)).filter((name) => name.startsWith('.move'))).toEqual([])
  })

  it('commits of a person on both sides, more files than a message names: two commands, each with its own list', async () => {
    const { from, into } = await cutAt('commit', 'from', (sides) => addMany(sides.from))
    commitWork(from)
    commitWork(into)
    mkdirSync(dirname(at(from, ONE)), { recursive: true })
    writeFileSync(at(from, ONE), 'mine\n')
    const commands = [...(await move(to)).said.matchAll(/git -C \S+ --literal-pathspecs commit .+?--pathspec-file-nul/gu)].map(([command]) => command)
    expect(commands).toHaveLength(2)
    for (const command of commands) runNamed(command, /.+/u)
    const all = [...FILES, ...MANY].sort()
    expect([committed(from), committed(into)]).toEqual([all.filter((file) => file !== ONE), all])
    expect([status(from).trim(), status(into), readFileSync(at(from, ONE), 'utf8')]).toEqual([`AM ${ONE}`, '', 'mine\n'])
  })

  it('a file that came back and was edited before it is committed is not in the command', async () => {
    const { from, into } = await cutAt('rm', 'from')
    commitWork(from)
    await move(to)
    writeFileSync(at(from, ONE), 'mine\n')
    runNamed((await move(to)).said, COMMIT)
    expect([committed(from), status(from).trim(), readFileSync(at(from, ONE), 'utf8')]).toEqual([FILES.filter((file) => file !== ONE).sort(), `AM ${ONE}`, 'mine\n'])
    const answer = await move(to)
    expect(answer.said).toContain(`workflow files among them (${ONE}): look at git -C ${from} diff, then commit them, then move again`)
    git(from, 'commit', '-q', '-a', '-m', 'mine')
    await movesNow(to)
    expect(readFileSync(at(into, ONE), 'utf8')).toBe('mine\n')
  })

  it('a file somebody writes where a copy was is not in the command that takes the copies out', async () => {
    const { into } = await cutAt('add', 'into')
    commitWork(into)
    await move(to)
    mkdirSync(dirname(at(into, ONE)), { recursive: true })
    writeFileSync(at(into, ONE), 'mine\n')
    runNamed((await move(to)).said, COMMIT)
    expect([committed(into), readFileSync(at(into, ONE), 'utf8')]).toEqual([FILES.filter((file) => file !== ONE).sort(), 'mine\n'])
  })

  it('a rollback cut off between the index and the files still says what to commit', async () => {
    const { from, fromName } = await cutAt('rm', 'from')
    commitWork(from)
    plan('checkout-index', fromName, 'cut')
    interrupted(await move(to))
    const answer = await move(to)
    expect(answer.said).toContain(`${FILES.length} files are back in ${from} as a change not committed yet`)
    runNamed(answer.said, COMMIT)
    await movesNow(to)
  })

  /** A day of work on the Tickets: one renamed, one deleted, both committed. */
  const RENAMED = '.scratch/epic-a/issues/01-renamed.md'
  function renameAndDrop(root: string): void {
    git(root, 'mv', ONE, RENAMED)
    git(root, 'rm', '-q', TWO)
    git(root, 'commit', '-q', '-m', 'rename 01, drop 02')
  }
  const tickets = (root: string): string[] => readdirSync(at(root, '.scratch/epic-a/issues')).sort()

  it.each(['add', 'commit'])('a Ticket renamed and one deleted after a cut in git %s, before anything was removed: neither comes back', async (command) => {
    const { from, into } = await cutAt(command, 'into')
    renameAndDrop(from)
    writeFileSync(at(from, 'HANDOFF.md'), 'edited\n')
    const refused = await move(to)
    expect(refused.said).toContain(`a move stopped half-way before was rolled back first: the move had deleted nothing in ${from} yet; `)
    expect(refused.said).not.toContain('are back in')
    expect(refused.said).toContain('commit or stash them first')
    expect(refused.said).not.toMatch(/not committed yet|not as committed/u)
    expect([tickets(from), status(from).trim(), has(into), existsSync(marker)]).toEqual([['01-renamed.md'], 'M HANDOFF.md', NONE, false])
    git(from, 'commit', '-q', '-a', '-m', 'edited')
    expect((await move(to)).code).toBe(0)
    expect([tickets(into), readFileSync(at(into, 'HANDOFF.md'), 'utf8')]).toEqual([['01-renamed.md'], 'edited\n'])
  })

  it('a marker of an earlier version does not say whether git rm began: they come back, the answer says so, and deleted again they stay out of the commit', async () => {
    const { from, into } = await cutAt('add', 'into')
    const old = JSON.parse(readFileSync(marker, 'utf8')) as Record<string, unknown>
    expect(old.removing).toBe(false)
    delete old.removing
    writeFileSync(marker, JSON.stringify(old))
    renameAndDrop(from)
    const answer = await move(to)
    expect(answer.said).toContain(`2 files are back in ${from} as a change not committed yet`)
    expect(answer.said).toContain('one that a person renamed or deleted there may be among them: delete it first with a plain rm, not git rm, after which the commit fails, or, to delete all the files of the commit, run git -C')
    expect(tickets(from)).toEqual(['01-one.md', '01-renamed.md', '02-two.md'])
    // Why the answer says a plain rm: git does not know the file after git rm, and the command names it.
    git(from, 'rm', '-q', '-f', ONE)
    expect(() => runNamed(answer.said, COMMIT)).toThrow()
    writeFileSync(at(from, ONE), textOf(ONE))
    git(from, 'add', '-f', ONE)
    rmSync(at(from, ONE))
    runNamed(answer.said, COMMIT)
    expect([tickets(from), status(from), git(from, 'ls-files', '--', ONE)]).toEqual([['01-renamed.md', '02-two.md'], '', ''])
    expect((await move(to)).code).toBe(0)
    expect(tickets(into)).toEqual(['01-renamed.md', '02-two.md'])
  })

  it.each([
    ['by the command the answer names', true],
    ['with a plain rm, after which there is nothing to commit: the next answer has the command for that', false],
  ])('every file that came back is deleted again %s (worfy-polish 508)', async (_what, named) => {
    const { from, into } = await cutAt('add', 'into')
    const old = JSON.parse(readFileSync(marker, 'utf8')) as Record<string, unknown>
    delete old.removing
    writeFileSync(marker, JSON.stringify(old))
    git(from, 'mv', ONE, RENAMED)
    git(from, 'commit', '-q', '-m', 'rename 01')
    const answer = await move(to)
    expect(answer.said).toContain(`a file is back in ${from} as a change not committed yet`)
    expect(answer.said).toContain('; when a person renamed or deleted it there, run git -C')
    if (named) runNamed(answer.said, /git -C \S+ --literal-pathspecs rm -f -- \S+(?= instead of the commit; run git)/u)
    else {
      rmSync(at(from, ONE))
      expect(() => runNamed(answer.said, COMMIT)).toThrow()
      const again = await move(to)
      expect(again.said).toContain('has uncommitted changes, workflow files among them')
      runNamed(again.said, /git -C \S+ --literal-pathspecs rm --cached .+?(?=, then move again)/u)
    }
    expect([tickets(from), status(from)]).toEqual([['01-renamed.md', '02-two.md'], ''])
    expect((await move(to)).code).toBe(0)
    expect(tickets(into)).toEqual(['01-renamed.md', '02-two.md'])
  })

  it('a cut right before git rm, with the marker saying it began: nothing was deleted, and the next move goes on', async () => {
    start(other(to))
    plan('rm', sidesOf(to).fromName, 'cut')
    interrupted(await move(to))
    expect([(JSON.parse(readFileSync(marker, 'utf8')) as { removing: boolean }).removing, has(sidesOf(to).from)]).toEqual([true, ALL])
    await movesNow(to)
  })

  it('the same cut, and the next move is refused: it says that no file is missing, not that they came back (worfy-polish 508)', async () => {
    start(other(to))
    const { from, fromName } = sidesOf(to)
    plan('rm', fromName, 'cut')
    interrupted(await move(to))
    writeFileSync(join(from, 'work.txt'), 'work\n')
    const answer = await move(to)
    expect(answer.said).toContain(`a move stopped half-way before was rolled back first: none of its files is missing in ${from}; `)
    expect(answer.said).not.toContain('are back in')
    expect([has(from), status(from).trim(), existsSync(marker)]).toEqual([ALL, '?? work.txt', false])
  })

  it('an amend that adds a file to the commit of the removal stays: the files come back as a change to commit', async () => {
    const { from, into } = await cutAt('commit', 'from')
    writeFileSync(join(from, 'work.txt'), 'work\n')
    git(from, 'add', 'work.txt')
    git(from, 'commit', '-q', '--amend', '--no-edit')
    const amended = head(from)
    const answer = await move(to)
    expect(answer.said).toContain(`${FILES.length} files are back in ${from} as a change not committed yet`)
    expect([head(from), committed(from).includes('work.txt'), has(from), has(into)]).toEqual([amended, true, ALL, NONE])
    runNamed(answer.said, COMMIT)
    await movesNow(to)
  })

  it('a merge that brought a newer Ticket and kept its removal: the answer names it', async () => {
    const { from } = await cutAt('commit', 'from', ({ from: root }) => {
      git(root, 'checkout', '-q', '-b', 'up')
      writeFileSync(at(root, ONE), 'newer\n')
      git(root, 'commit', '-q', '-a', '-m', 'newer')
      git(root, 'checkout', '-q', 'main')
    })
    expect(() => git(from, 'merge', '-q', 'up')).toThrow()
    git(from, 'rm', '-q', ONE)
    git(from, 'commit', '-q', '-m', 'merged')
    expect((await move(to)).said).toContain(`the history there has another version of ${ONE} since the move began`)
  })

  it('the branch to go back to is open in another worktree: the answer says where', async () => {
    const { from } = await cutAt('commit', 'from')
    git(from, 'checkout', '-q', '-b', 'e/01')
    const linked = join(scratch, 'linked')
    git(from, 'worktree', 'add', '-q', linked, 'main')
    const answer = await move(to)
    expect(answer.said).toContain(`it is open in the worktree ${linked}, check out another one there first; run git -C ${from} checkout main, then move again`)
    git(linked, 'checkout', '-q', '-b', 'e/02')
    runNamed(answer.said, /git -C \S+ checkout \S+(?=, then)/u)
    await movesNow(to)
  })

  it.each([
    ['by name', false],
    ['from a list', true],
  ])('the files to check out on a branch of another line, %s: what a person wrote there is not written over, whatever the command', async (_how, many) => {
    const { from, into } = await cutAt('rm', 'from', ({ from: root }) => {
      if (many) addMany(root)
    })
    // A branch with a Ticket of its own at the place of one, edited since, and one written anew that git ignores.
    git(from, 'checkout', '-q', '--orphan', 'elsewhere')
    mkdirSync(dirname(at(from, ONE)), { recursive: true })
    writeFileSync(at(from, TWO), 'theirs\n')
    git(from, 'add', '-A')
    git(from, 'commit', '-q', '-m', 'elsewhere')
    writeFileSync(at(from, TWO), 'edited\n')
    writeFileSync(at(from, ONE), 'written anew\n')
    mkdirSync(join(from, '.git', 'info'), { recursive: true })
    writeFileSync(join(from, '.git', 'info', 'exclude'), '01-one.md\n')
    const old = JSON.parse(readFileSync(marker, 'utf8')) as Record<string, unknown>
    delete old.fromRef
    writeFileSync(marker, JSON.stringify(old))
    const theirs = (): string[] => [readFileSync(at(from, ONE), 'utf8'), readFileSync(at(from, TWO), 'utf8')]
    const answer = await move(to)
    expect(answer.said).toContain('are missing there')
    expect(answer.said.includes('--pathspec-from-file=')).toBe(many)
    runNamed(answer.said, CHECKOUT)
    expect(theirs()).toEqual(['written anew\n', 'edited\n'])
    expect([has(from), hasMany(from)]).toEqual([ALL, many])
    git(from, 'commit', '-q', '-m', 'back')
    // Nothing is missing now; the one written anew is only unknown to git.
    const next = await move(to)
    expect(next.said).toContain(`files of the move stand there that git does not have (${ONE})`)
    runNamed(next.said, ADD)
    expect([theirs(), status(from).trim().split('\n')]).toEqual([['written anew\n', 'edited\n'], [`A  ${ONE}`, ` M ${TWO}`]])
    git(from, 'commit', '-q', '-a', '-m', 'mine')
    await movesNow(to)
    expect([readFileSync(at(into, ONE), 'utf8'), readFileSync(at(into, TWO), 'utf8')]).toEqual(['written anew\n', 'edited\n'])
  })

  it('an amend of the commit of the move keeps the version of the person', async () => {
    const { from, into } = await cutAt('rm', 'from')
    writeFileSync(at(into, ONE), 'mine\n')
    git(into, 'commit', '-q', '-a', '--amend', '--no-edit')
    const amended = head(into)
    const refused = await move(to)
    expect(refused.said).toContain(`copies changed since the move (${ONE})`)
    expect([readFileSync(at(into, ONE), 'utf8'), existsSync(marker)]).toEqual(['mine\n', true])
    rmSync(at(into, ONE))
    const answer = await move(to)
    expect(answer.said).toContain('the copies are out of')
    expect([head(into), git(into, 'show', `HEAD:${ONE}`)]).toEqual([amended, 'mine\n'])
    expect(has(into)).toEqual(NONE)
    whole(from)
  })

  it('an amend of the commit of the move on the side the files left stays, with what it wrote', async () => {
    const { from, into } = await cutAt('commit', 'from')
    mkdirSync(dirname(at(from, ONE)), { recursive: true })
    writeFileSync(at(from, ONE), 'mine\n')
    git(from, 'add', '-A')
    git(from, 'commit', '-q', '--amend', '--no-edit')
    const amended = head(from)
    expect((await move(to)).said).toContain(`${FILES.length - 1} files are back in ${from} as a change not committed yet`)
    expect([head(from), readFileSync(at(from, ONE), 'utf8'), has(from), has(into)]).toEqual([amended, 'mine\n', ALL, NONE])
  })

  it.each([
    ['an amend that adds a file to the commit of the move', 'commit', ['commit', '-q', '--amend', '--no-edit'], true],
    ['a commit of just the copies the move had staged', 'add', ['commit', '-q', '-m', 'mine'], false],
  ] as const)('%s stays: the copies go as a change to commit', async (_what, command, args, more) => {
    const { from, into } = await cutAt(command, 'into')
    if (more) {
      writeFileSync(join(into, 'work.txt'), 'work\n')
      git(into, 'add', 'work.txt')
    }
    git(into, ...args)
    const theirs = head(into)
    expect((await move(to)).said).toContain(`the copies are out of ${into} as a change not committed yet`)
    expect([head(into), has(into), existsSync(join(into, 'work.txt'))]).toEqual([theirs, NONE, more])
    whole(from)
  })

  it.each(['from', 'into'] as const)('another branch checked out on the side "%s" with the commit of the move on the first one: refused with the command', async (side) => {
    const sides = await cutAt('commit', side)
    const root = sides[side]
    // In a folder the move made the branch has the name git gives a new repository here.
    const first = git(root, 'symbolic-ref', '--short', 'HEAD').trim()
    git(root, 'checkout', '-q', '-b', 'e/01')
    const state = (): unknown[] => [has(repo), has(workflow), head(root), git(root, 'rev-parse', first).trim()]
    const now = state()
    const answer = await move(to)
    expect(answer.said).toContain(`the commit of the move is on the branch ${first} of ${root}, and e/01 is checked out there`)
    expect(answer.said).not.toContain('rolled back')
    expect([state(), existsSync(marker)]).toEqual([now, true])
    runNamed(answer.said, /git -C \S+ checkout \S+(?=, then)/u)
    await movesNow(to)
    // The commit of the cut move is not left in the first branch below the one of this move.
    expect(git(root, 'log', '--format=%s', first).trim().split('\n').filter((line) => line.startsWith('Move the workflow files'))).toHaveLength(1)
  })

  it('a branch of another line checked out where files are missing: refused with the branch to go back to, or the files to check out', async () => {
    const { from } = await cutAt('rm', 'from')
    git(from, 'checkout', '-q', '--orphan', 'elsewhere')
    writeFileSync(join(from, 'work.txt'), 'work\n')
    git(from, 'add', '-A')
    git(from, 'commit', '-q', '-m', 'elsewhere')
    const answer = await move(to)
    expect(answer.said).toContain(`another branch checked out than the move began on: run git -C ${from} checkout main, then move again`)
    expect([has(from), existsSync(marker)]).toEqual([NONE, true])
    // A marker of an earlier version knows no branch.
    const old = JSON.parse(readFileSync(marker, 'utf8')) as Record<string, unknown>
    delete old.fromRef
    delete old.toRef
    writeFileSync(marker, JSON.stringify(old))
    const named = await move(to)
    expect(named.said).toContain('files are missing there')
    expect([has(from), existsSync(marker)]).toEqual([NONE, true])
    runNamed(named.said, CHECKOUT)
    expect(has(from)).toEqual(ALL)
    // Not committed as told: the next answer has the command for that too.
    const last = await move(to)
    expect(last.said).toContain('the move was rolled back')
    expect([has(from), existsSync(marker)]).toEqual([ALL, false])
    runNamed(last.said, COMMIT)
    await movesNow(to)
  })

  it('the commit the move began at rewritten on the same branch: the files come back all the same', async () => {
    const { from } = await cutAt('rm', 'from')
    writeFileSync(join(from, 'work.txt'), 'work\n')
    git(from, 'add', 'work.txt')
    git(from, 'commit', '-q', '--amend', '-m', 'rewritten')
    const answer = await move(to)
    expect(answer.said).toContain(`${FILES.length} files are back in ${from} as a change not committed yet`)
    expect([has(from), lastSubject(from), existsSync(marker)]).toEqual([ALL, 'rewritten', false])
  })

  it('a move the other way says that the files came back', async () => {
    const { from } = await cutAt('rm', 'from')
    const answer = await move(other(to))
    expect(answer.code).toBe(1)
    expect(answer.said).toContain(`a move stopped half-way before was rolled back first: its files are back in ${from}`)
    expect(answer.said).toContain('is already in')
    whole(from)
  })

  it('a next move that fails too says of both: the files came back, and this one was rolled back', async () => {
    const { from, intoName } = await cutAt('rm', 'from')
    plan('commit', intoName, 'exit 1')
    const answer = await move(to)
    expect(answer.said).toMatch(/was rolled back first: its files are back in [^;]+; git commit in .+ failed: exit 1; the move was rolled back$/u)
    whole(from)
  })
})

describe.skipIf(process.platform === 'win32')('a folder that is not as the move left it', () => {
  it("a person's file beside half a repository of the move is kept: named, and once it is elsewhere the next move goes on", async () => {
    const before = start('full')
    plan('init', 'workflow', `mkdir -p ${sh(join(workflow, '.git', 'objects'))}; cut`)
    interrupted(await move('silent'))
    writeFileSync(join(workflow, 'note.md'), 'mine\n')
    const answer = await move('silent')
    expect(answer.said).toContain('files that are not of the move (note.md)')
    expect([readFileSync(join(workflow, 'note.md'), 'utf8'), existsSync(marker)]).toEqual(['mine\n', true])
    rmSync(join(workflow, 'note.md'))
    await nextMoves('silent', before)
  })

  it('files a branch of another line has at the same places are not the copies: they stay; with a marker that knows no branch it is refused', async () => {
    start('silent')
    plan('add', 'demo', 'real "$@"; cut')
    interrupted(await move('full'))
    git(repo, 'checkout', '-q', '--orphan', 'elsewhere')
    git(repo, 'commit', '-q', '-m', 'elsewhere')
    const kept = readFileSync(marker, 'utf8')
    const old = JSON.parse(kept) as Record<string, unknown>
    delete old.toRef
    writeFileSync(marker, JSON.stringify(old))
    expect((await move('silent')).said).toContain('check out the branch that has it, then move again')
    expect([has(repo), status(repo), existsSync(marker)]).toEqual([ALL, '', true])
    writeFileSync(marker, kept)
    expect((await move('silent')).said).toContain('was rolled back first')
    expect([has(repo), status(repo), existsSync(marker)]).toEqual([ALL, '', false])
    whole(workflow)
  })

  it('a file git wrote only the beginning of is not taken for whole: the next move names it, and the committed one can be taken back', async () => {
    const before = start('silent')
    plan('rm', 'workflow', 'real "$@"; exit 1')
    plan('checkout-index', 'workflow', `real "$@"; printf '# ' >${sh(at(workflow, ONE))}; exit 1`)
    expect((await move('full')).said).toContain('could not be put back')
    const answer = await move('full')
    expect(answer.said).toContain(`none of its files is missing in ${workflow}; not as committed there: ${ONE} — edited since, or cut off while git wrote it`)
    expect(answer.said).toContain('has uncommitted changes')
    expect(has(repo)).toEqual(NONE)
    git(workflow, 'checkout', '--', ONE)
    whole(workflow)
    expect((await move('full')).code).toBe(0)
    whole(repo)
    expect(count(repo)).toBe(before.repo + 1)
  })

  it('a file somebody put into the folder the move made keeps its repository', async () => {
    start('full')
    plan('commit', 'workflow', `echo mine >${sh(join(workflow, 'note.md'))}; exit 1`)
    const answer = await move('silent')
    expect(answer.said).toContain(`the git repository made in ${workflow} stays`)
    expect([readFileSync(join(workflow, 'note.md'), 'utf8'), status(workflow).trim(), has(workflow)]).toEqual(['mine\n', '?? note.md', NONE])
    whole(repo)
  })

  it.each(['workflow', 'demo'] as const)('the folder of the side "%s" is gone: said, the marker stays, and with the folder back the next move goes on', async (side) => {
    const before = start('silent')
    plan('rm', 'workflow', 'real "$@"; cut')
    interrupted(await move('full'))
    const root = side === 'workflow' ? workflow : repo
    renameSync(root, join(scratch, 'away'))
    // In this process: `profile-set -C` finds no Project without its repository.
    const recover = `const { recoverMove } = require(${JSON.stringify(join(process.cwd(), 'harness', 'lib', 'workflow-move.cjs'))}); process.stdout.write(JSON.stringify(recoverMove(${JSON.stringify(dirname(marker))}, { mode: 'silent' })))`
    const answer = JSON.parse(execFileSync(NODE, ['-e', recover], { env: env(), encoding: 'utf8' })) as { said: string; rolledBack: boolean }
    expect(answer.said).toContain(`${root} is gone`)
    expect(answer.said).not.toContain('rolled back')
    expect([answer.rolledBack, existsSync(marker)]).toEqual([false, true])
    // The Tickets stand whole on the side that is there.
    expect(has(side === 'workflow' ? repo : workflow)).toEqual(ALL)
    renameSync(join(scratch, 'away'), root)
    await nextMoves('full', before)
  })
})

describe.skipIf(process.platform === 'win32')('the lock of a move that outlives the signal', () => {
  it('stays fresh after SIGTERM to the group: no second move starts beside the first', async () => {
    start('silent')
    // With a repository there the move takes the lock of the Harness home too.
    git(harnessHome, 'init', '-q')
    // The keeper touches the lock four times in this limit.
    staleMs = '4000'
    // git add that does not end on SIGTERM.
    plan('add', 'demo', `trap '' TERM; : >"$CUTS/ready"; i=0; while [ ! -e "$CUTS/go" ] && [ $i -lt 300 ]; do sleep 0.1; i=$((i + 1)); done; real "$@"`)
    const first = move('full')
    // That of the profile, and that of the Harness home, where the move ends with a commit (worfy-polish ticket 511).
    const owners = [join(harnessHome, 'projects', 'demo', '.profile-set.lock', 'owner'), join(harnessHome, '.project-connect.lock', 'owner')]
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
    for (const owner of owners) utimesSync(owner, old, old)
    await until(() => owners.every((owner) => Date.now() - statSync(owner).mtimeMs < 1_800_000))
    writeFileSync(join(cuts, 'go'), '')
    expect((await first).code).toBe(0)
    whole(repo)
    expect(owners.map((owner) => existsSync(dirname(owner)))).toEqual([false, false])
  })
})
