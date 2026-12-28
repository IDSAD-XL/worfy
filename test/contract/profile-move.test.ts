// The move of the workflow files between Full and Silent mode (worfy-polish ticket 81): `profileEdit.move` of
// src/main/ipc/profile-edit.ts over the real harness/bin/profile-set --move, in a temporary Harness home with
// one registered Project whose repository holds tickets, a spec, an ADR and a state file. Full -> Silent moves
// them into the default Workflow folder with a commit on each side, and bin/profile prints mode silent; Silent
// -> Full brings them back. A Session of the Project at work refuses the move before profile-set runs; an idle
// one does not, unless it is a Product Session (ticket 505); a git worktree of the Project outside its root is the
// Project's. A move cut off inside git is of profile-move-cut.test.ts. Uncommitted changes and an open PR of a ticket's branch are refused by the Harness with
// nothing changed, and so are workflow files git ignores, by name; system files (.DS_Store) stand in no move's
// way; a failure half-way leaves both sides and the Profile as they were. Over the real Tickets and
// documents watches (WorkflowHub, DocsHub) and the real layout reader (bin/profile, bin/ticket), the watches
// follow the files to the Workflow folder: the layout of the root is read again, not taken from the cache, and
// a change there reaches both. Against `origin`, a bare repository on this disk (ticket 416): a checkout behind main,
// unsaved edits of the Epic overview and a background task of an idle Session refuse the move, and back in Full mode the
// answer says when main lacks the commit; which checkout is behind is of profile-move-main.test.ts. gh is a node stand-in (PROFILE_SET_GH) that prints a prepared list: no real gh,
// no network.
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionRegistry } from '../../src/main/agent/session/registry'
import { DocsHub } from '../../src/main/docs/watch'
import { readProjectLayout, type ProjectLayout } from '../../src/main/workflow/folder'
import type { ProfileRun, ProfileRunner } from '../../src/main/workflow/profile'
import { WorkflowHub } from '../../src/main/workflow/watch'
import type { SessionState } from '../../src/shared/agent/events'
import type { DocsState } from '../../src/shared/ipc/docs'
import type { ProfileEditRead } from '../../src/shared/ipc/profile-edit'
import { NODE } from '../harness-node'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({
  app: { on: () => undefined, getVersion: () => '0.2.0', isPackaged: false, getAppPath: () => '/' },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: {},
  shell: {},
}))
vi.mock('../../src/main/harness/script-env', () => ({ harnessScriptEnv: () => Promise.resolve(process.env) }))

const { profileEditHandlers, holdProjectWatches, moveSessionsOf } = await import('../../src/main/ipc/profile-edit')
const { docsSource } = await import('../../src/main/ipc/docs')
const { idle } = await import('../../src/main/update/idle')
type Handlers = ReturnType<typeof profileEditHandlers>
type Run = { code: number | null; stdout: string; stderr: string }

const BIN = join(process.cwd(), 'harness', 'bin')

let scratch: string
let harnessHome: string
let repo: string
let workflow: string
let profileJson: string
let ghAnswer: string
let failAt: string
let sessions: { cwd: string; state: SessionState; backgroundTasks?: number; product?: boolean }[]
let holds: string[]
let moves: string[][]
let forgotten: string[]

function git(cwd: string, ...args: string[]): string {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], { cwd, env, encoding: 'utf8' })
}

/** The temporary homes, gh as the stand-in, and nothing of the machine's registry or profiles. */
function harnessEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: join(scratch, 'home'),
    USERPROFILE: join(scratch, 'home'),
    HARNESS_HOME: harnessHome,
    PROFILE_SET_GH: join(scratch, 'gh-stand-in.mjs'),
    GH_ANSWER: ghAnswer,
    GH_TOKEN: 'invalid',
    PROFILE_SET_MOVE_FAIL_AT: failAt,
  }
  for (const key of ['CLAUDE_GATE_CONFIG', 'CLAUDE_PROFILES_DIR', 'EVAL_HARNESS_HOME', 'ELECTRON_RUN_AS_NODE', 'GITHUB_TOKEN']) delete env[key]
  return env
}

/** The real bin/profile-set. */
function profileSet(args: readonly string[], stdin?: string): Promise<Run> {
  if (args.includes('--move')) moves.push([...args])
  return new Promise((done, fail) => {
    const child = spawn(NODE, [join(BIN, 'profile-set'), ...args], { env: harnessEnv(), windowsHide: true })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()))
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()))
    child.on('error', fail)
    child.on('close', (code) => done({ code, stdout, stderr }))
    child.stdin.end(stdin ?? '')
  })
}

/** A Harness script run as worfy runs it, in the temporary homes. */
const script =
  (name: 'profile' | 'ticket'): ProfileRunner =>
  (cwd, args) =>
    new Promise<ProfileRun>((done) => {
      execFile(NODE, [join(BIN, name), ...args], { cwd, env: harnessEnv(), encoding: 'utf8', windowsHide: true }, (error, stdout, stderr) => {
        done({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout, stderr })
      })
    })

/** The real bin/epic-status, as the Tickets watch runs it. */
const epicStatus = (cwd: string, ref: string | null): Promise<string> =>
  new Promise((done, fail) => {
    execFile(NODE, [join(BIN, 'epic-status'), '--json', ...(ref === null ? [] : ['--ref', ref])], { cwd, env: harnessEnv(), encoding: 'utf8', windowsHide: true }, (error, stdout, stderr) => {
      if (error) fail(new Error(`epic-status: ${stderr}`))
      else done(stdout)
    })
  })

/** The real layout reader over the temporary homes; the cache keeps an answer until it is forgotten, so a stale one shows. */
const readLayout = (root: string): Promise<ProjectLayout> => readProjectLayout({ root, claudeHome: join(scratch, 'home', '.claude'), env: harnessEnv(), run: script('profile'), runTicket: script('ticket'), log: () => undefined })
function layoutCache(): { get: (root: string) => Promise<ProjectLayout>; forget: (root: string) => void } {
  const cached = new Map<string, Promise<ProjectLayout>>()
  return {
    get: (root) => {
      const hit = cached.get(root) ?? readLayout(root)
      cached.set(root, hit)
      return hit
    },
    forget: (root) => {
      forgotten.push(root)
      cached.delete(root)
    },
  }
}

const profileField = (field: string): string => spawnSync(NODE, [join(BIN, 'profile'), '-C', repo, '--field', field], { env: harnessEnv(), encoding: 'utf8', windowsHide: true }).stdout.trim()

const handlers = (others: readonly string[] = []): Handlers =>
  profileEditHandlers({
    projects: () => [repo, ...others].map((path) => ({ path })),
    profileSet,
    layouts: layoutCache(),
    sessions: () => Promise.resolve(sessions),
    holdWatches: (root) => {
      holds.push(`hold ${root}`)
      return Promise.resolve(() => {
        holds.push(`watch again ${root}`)
        return Promise.resolve()
      })
    },
  })

async function call(module: Handlers, channel: string, input: unknown): Promise<unknown> {
  const handler = module.find((entry) => entry.channel.name === channel)
  if (handler === undefined) throw new Error(`no handler of ${channel}`)
  return handler.handle(input as never, {} as never)
}

type Available = Extract<ProfileEditRead, { available: true }>
const read = async (module: Handlers): Promise<Available> => (await call(module, 'profileEdit.read', { root: repo })) as Available
const move = async (module: Handlers, to: 'full' | 'silent'): Promise<unknown> => {
  const state = await read(module)
  return call(module, 'profileEdit.move', { root: repo, to, folder: null, expected: state.fixedFingerprint })
}

const PROFILE = {
  schema: 2,
  name: 'demo',
  mode: 'full',
  commands: { verify: 'make check' },
  tickets: { root: '.scratch', path: '.scratch/<epic>/issues/NN-*.md', branch: '<epic>/<NN>' },
  workflow: { folder: null },
  docs: { adr_dir: 'docs/adr', handoff: { path: 'HANDOFF.md' } },
}
const WORKFLOW_FILES = ['.scratch/epic-a/issues/01-one.md', '.scratch/epic-a/spec.md', 'docs/adr/0001-a.md', 'HANDOFF.md']
const profileText = (): string => readFileSync(profileJson, 'utf8')
const count = (cwd: string): number => Number(git(cwd, 'rev-list', '--count', 'HEAD').trim())
const has = (root: string): boolean[] => WORKFLOW_FILES.map((file) => existsSync(join(root, file)))

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-profile-move-')))
  harnessHome = join(scratch, 'hh')
  repo = join(scratch, 'r', 'demo')
  workflow = join(harnessHome, 'projects', 'demo', 'workflow')
  ghAnswer = '[]'
  failAt = ''
  sessions = []
  holds = []
  moves = []
  forgotten = []
  mkdirSync(join(scratch, 'home'), { recursive: true })
  mkdirSync(join(harnessHome, 'gate'), { recursive: true })
  mkdirSync(join(harnessHome, 'projects', 'demo'), { recursive: true })
  for (const dir of ['.scratch/epic-a/issues', 'docs/adr', 'src']) mkdirSync(join(repo, dir), { recursive: true })
  for (const file of WORKFLOW_FILES) writeFileSync(join(repo, file), `# ${file}\n`)
  writeFileSync(join(repo, 'src', 'a.txt'), 'code\n')
  git(repo, 'init', '-q')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'init')
  git(repo, 'remote', 'add', 'origin', 'https://example.invalid/demo.git')
  writeFileSync(
    join(scratch, 'gh-stand-in.mjs'),
    'process.stdout.write(process.env.GH_ANSWER ?? "[]")\n',
  )
  writeFileSync(join(harnessHome, 'gate', 'config.json'), JSON.stringify({ repos: [{ key: 'demo', match: repo, profile: 'demo' }] }))
  profileJson = join(harnessHome, 'projects', 'demo', 'profile.json')
  writeFileSync(profileJson, `${JSON.stringify(PROFILE, null, 2)}\n`)
  writeFileSync(join(harnessHome, '.gitignore'), '/*\n!/.gitignore\n!/projects/\n/projects/*/workflow/\n!/gate/\n/gate/*\n!/gate/config.json\n')
  git(harnessHome, 'init', '-q')
  git(harnessHome, 'add', '-A')
  git(harnessHome, 'commit', '-q', '-m', 'init')
})

afterEach(() => {
  removeTestTree(scratch)
})

/** Commits a .gitignore with `lines` in `side`, and takes the paths of `untrack` out of git: they stay on disk, ignored. */
function ignore(side: string, lines: string, untrack: string[] = []): void {
  writeFileSync(join(side, '.gitignore'), lines)
  if (untrack.length > 0) git(side, 'rm', '-r', '-q', '--cached', '--', ...untrack)
  git(side, 'add', '-A')
  git(side, 'commit', '-q', '-m', 'ignore')
  expect(git(side, 'status', '--porcelain')).toBe('')
}

describe('profileEdit.move over the real bin/profile-set --move', () => {
  it('Full -> Silent moves the workflow files into the Workflow folder with a commit on each side, and back', async () => {
    const module = handlers()
    const state = await read(module)
    expect(state.fixed).toEqual({ mode: 'full', 'workflow.folder': null })
    expect(state.fixedFingerprint).toMatch(/^sha256:[0-9a-f]{64}$/u)

    const toSilent = await call(module, 'profileEdit.move', { root: repo, to: 'silent', folder: null, expected: state.fixedFingerprint })
    expect(toSilent).toEqual({ status: 'moved', mode: 'silent', folder: realpathSync.native(workflow), files: 4, warning: null, ignored: [], recovered: null, qmd: [], notInMain: null })
    expect(profileField('mode')).toBe('silent')
    expect(has(workflow)).toEqual([true, true, true, true])
    expect(has(repo)).toEqual([false, false, false, false])
    expect(existsSync(join(repo, 'src', 'a.txt'))).toBe(true)
    expect([count(repo), count(workflow)]).toEqual([2, 1])
    expect(git(harnessHome, 'log', '-1', '--format=%s').trim()).toBe('Move demo to Silent mode')
    expect(holds).toEqual([`hold ${repo}`, `watch again ${repo}`])
    expect(forgotten).toEqual([repo])

    const after = await read(module)
    expect([after.interrupted, after.severalRepos]).toEqual([false, false])
    expect(after.fixed).toEqual({ mode: 'silent', 'workflow.folder': realpathSync.native(workflow) })
    const toFull = await call(module, 'profileEdit.move', { root: repo, to: 'full', folder: null, expected: after.fixedFingerprint })
    expect(toFull).toEqual({ status: 'moved', mode: 'full', folder: null, files: 4, warning: null, ignored: [], recovered: null, qmd: [], notInMain: null })
    expect(profileField('mode')).toBe('full')
    expect(has(repo)).toEqual([true, true, true, true])
    expect(has(workflow)).toEqual([false, false, false, false])
    expect([count(repo), count(workflow)]).toEqual([3, 2])
  })

  describe('the Claude attribution lines of a Project that moves to Silent mode (worfy-polish ticket 546)', () => {
    const attribute = (value: string | undefined): void => {
      writeFileSync(profileJson, `${JSON.stringify({ ...PROFILE, ...(value === undefined ? {} : { attribution: value }) }, null, 2)}\n`)
      git(harnessHome, 'commit', '-q', '--allow-empty', '-am', 'attribution')
    }
    const toSilent = async (module: Handlers, choice: object): Promise<unknown> =>
      call(module, 'profileEdit.move', { root: repo, to: 'silent', folder: null, expected: (await read(module)).fixedFingerprint, ...choice })

    it('an "on" written in the Profile stays, and the answer says so', async () => {
      attribute('on')
      expect(await toSilent(handlers(), {})).toMatchObject({ status: 'moved', attributionLines: { on: true, problem: null } })
      expect([profileField('mode'), profileField('attribution')]).toEqual(['silent', 'on'])
    })

    it('turned off with the move when the person chose it, in a commit of its own', async () => {
      attribute('on')
      expect(await toSilent(handlers(), { attribution: 'off' })).toMatchObject({ status: 'moved', warning: null, attributionLines: { on: false, problem: null } })
      expect([profileField('mode'), profileField('attribution')]).toEqual(['silent', 'off'])
      expect(git(harnessHome, 'log', '-2', '--format=%s').trim().split('\n')).toEqual(['Set attribution of demo', 'Move demo to Silent mode'])
    })

    it.each([[undefined], ['off']])('attribution %s: nothing to say, nothing written', async (value) => {
      attribute(value)
      const answer = (await toSilent(handlers(), {})) as object
      expect(answer).toMatchObject({ status: 'moved' })
      expect(answer).not.toHaveProperty('attributionLines')
      expect(profileField('attribution')).toBe('off')
      expect((JSON.parse(profileText()) as { attribution?: string }).attribution).toBe(value)
    })

    it('a move to Full mode says nothing of the lines and writes nothing, even asked to turn them off', async () => {
      attribute('on')
      const module = handlers()
      expect(await toSilent(module, {})).toMatchObject({ status: 'moved' })
      const answer = (await call(module, 'profileEdit.move', { root: repo, to: 'full', folder: null, expected: (await read(module)).fixedFingerprint, attribution: 'off' })) as object
      expect(answer).toMatchObject({ status: 'moved', mode: 'full' })
      expect(answer).not.toHaveProperty('attributionLines')
      expect([profileField('mode'), profileField('attribution')]).toEqual(['full', 'on'])
    })

    it('a refused move turns nothing off', async () => {
      attribute('on')
      writeFileSync(join(repo, 'src', 'a.txt'), 'changed\n')
      expect(await toSilent(handlers(), { attribution: 'off' })).toMatchObject({ status: 'refused' })
      expect([profileField('mode'), profileField('attribution')]).toEqual(['full', 'on'])
    })

    it('a write that fails after the move: the move stands, and the answer says why the lines are still on', async () => {
      attribute('on')
      const module = profileEditHandlers({
        projects: () => [{ path: repo }],
        profileSet: (args, stdin) => (args.includes('--set') ? Promise.resolve({ code: 6, stdout: '', stderr: 'profile-set: another profile-set is writing' }) : profileSet(args, stdin)),
        profileMove: profileSet,
        layouts: layoutCache(),
        sessions: () => Promise.resolve([]),
        holdWatches: () => Promise.resolve(() => Promise.resolve()),
      })
      expect(await toSilent(module, { attribution: 'off' })).toMatchObject({ status: 'moved', attributionLines: { on: true, problem: expect.stringContaining('another profile-set is writing') as unknown as string } })
      expect([profileField('mode'), profileField('attribution')]).toEqual(['silent', 'on'])
    })
  })

  it('a Session of the Project at work refuses the move before profile-set runs; an idle one does not', async () => {
    const module = handlers()
    const before = profileText()
    sessions = [{ cwd: join(repo, 'src'), state: 'busy' }]
    const refused = (await move(module, 'silent')) as { status: string; reason: string }
    expect(refused.status).toBe('refused')
    expect(refused.reason).toContain('a Session of the Project is at work')
    expect(moves).toEqual([])
    expect(holds).toEqual([])
    expect(profileText()).toBe(before)
    expect(has(repo)).toEqual([true, true, true, true])

    sessions = [{ cwd: repo, state: 'idle' }, { cwd: join(scratch, 'elsewhere'), state: 'busy' }]
    expect(await move(module, 'silent')).toMatchObject({ status: 'moved', mode: 'silent' })
  })

  it('a Session at work in the current Workflow folder, outside the root, refuses the move back to Full', async () => {
    const module = handlers()
    expect(await move(module, 'silent')).toMatchObject({ status: 'moved', mode: 'silent' })
    const before = profileText()
    const movesBefore = moves.length
    sessions = [{ cwd: join(workflow, 'x'), state: 'busy' }]
    const refused = (await move(module, 'full')) as { status: string; reason: string }
    expect(refused.status).toBe('refused')
    expect(refused.reason).toContain('a Session of the Project is at work')
    expect(moves.length).toBe(movesBefore)
    expect(profileText()).toBe(before)
    expect(has(workflow)).toEqual([true, true, true, true])
    expect(has(repo)).toEqual([false, false, false, false])

    sessions = []
    expect(await move(module, 'full')).toMatchObject({ status: 'moved', mode: 'full' })
    expect(has(repo)).toEqual([true, true, true, true])
  })

  it('an idle Session with a live background task refuses the move like one at work, in the Workflow folder too', async () => {
    const module = handlers()
    const before = profileText()
    sessions = [{ cwd: join(repo, 'src'), state: 'idle', backgroundTasks: 1 }]
    const refused = (await move(module, 'silent')) as { status: string; reason: string }
    expect(refused.status).toBe('refused')
    expect(refused.reason).toContain('a Session of the Project has a background task running')
    expect([moves, holds]).toEqual([[], []])
    expect(profileText()).toBe(before)

    sessions = [{ cwd: repo, state: 'idle', backgroundTasks: 0 }, { cwd: join(scratch, 'elsewhere'), state: 'idle', backgroundTasks: 2 }]
    expect(await move(module, 'silent')).toMatchObject({ status: 'moved' })
    sessions = [{ cwd: workflow, state: 'idle', backgroundTasks: 1 }, { cwd: repo, state: 'idle', backgroundTasks: 3 }]
    expect(((await move(module, 'full')) as { reason: string }).reason).toContain('2 Sessions of the Project have a background task running')
  })

  it.each<SessionState>(['starting', 'idle', 'busy', 'needs_permission', 'error'])('an open Product Session refuses the move, in the state %s too', async (state) => {
    const module = handlers()
    const before = profileText()
    sessions = [{ cwd: repo, state, product: true }]
    const refused = (await move(module, 'silent')) as { status: string; reason: string }
    expect(refused).toEqual({ status: 'refused', reason: 'a Product Session of the Project is open, and it writes only to the folder it was started with: close it, then move the files' })
    expect([moves, holds]).toEqual([[], []])
    expect(profileText()).toBe(before)

    // One of another Project stops nothing.
    sessions = [{ cwd: join(scratch, 'elsewhere'), state, product: true }]
    expect(await move(module, 'silent')).toMatchObject({ status: 'moved' })
  })

  it('a Session in a git worktree of the Project outside its root counts as one inside it', async () => {
    const outside = join(scratch, 'trees', '05')
    const other = join(scratch, 'other')
    git(repo, 'worktree', 'add', '-q', '-b', 'side', outside)
    git(scratch, 'init', '-q', other)
    // The other repository is a Project of worfy too.
    const module = handlers([other])
    sessions = [{ cwd: outside, state: 'busy' }]
    expect(((await move(module, 'silent')) as { reason: string }).reason).toContain('a Session of the Project is at work')
    sessions = [{ cwd: join(outside, 'src'), state: 'idle', backgroundTasks: 1 }]
    expect(((await move(module, 'silent')) as { reason: string }).reason).toContain('has a background task running')
    sessions = [{ cwd: outside, state: 'idle', product: true }]
    expect(((await move(module, 'silent')) as { reason: string }).reason).toContain('a Product Session of the Project is open')
    expect(moves).toEqual([])
    sessions = [{ cwd: outside, state: 'idle' }, { cwd: other, state: 'busy' }]
    expect(await move(module, 'silent')).toMatchObject({ status: 'moved' })
  })

  it('a Product Session of a Project inside this one stops the move of that one only; one in the Workflow folder is of this one', async () => {
    const nested = join(repo, 'packages', 'inner')
    mkdirSync(nested, { recursive: true })
    const module = handlers([nested])
    sessions = [{ cwd: nested, state: 'idle', product: true }]
    expect(await move(module, 'silent')).toMatchObject({ status: 'moved' })
    sessions = [{ cwd: join(workflow, 'product'), state: 'idle', product: true }]
    expect(((await move(module, 'full')) as { reason: string }).reason).toContain('a Product Session of the Project is open')
  })

  it.each([
    ['a Product Session opened', { state: 'idle', product: true }, 'a Product Session of the Project is open'],
    ['a Session set to work', { state: 'busy' }, 'a Session of the Project is at work'],
  ] as const)('%s after the first look, before the files move, stops the move', async (_what, session, reason) => {
    let release = 0
    const module = profileEditHandlers({
      projects: () => [{ path: repo }],
      profileSet,
      layouts: layoutCache(),
      sessions: () => Promise.resolve(sessions),
      holdWatches: () => {
        sessions = [{ cwd: repo, ...session }]
        return Promise.resolve(() => {
          release += 1
          return Promise.resolve()
        })
      },
    })
    sessions = []
    const before = profileText()
    expect(((await move(module, 'silent')) as { status: string; reason: string }).reason).toContain(reason)
    expect([moves, release, profileText()]).toEqual([[], 1, before])
  })

  it('a Product Session opened while the files move is named in the answer; one of another Project, or a look that fails, is not', async () => {
    let after: () => Promise<typeof sessions> = () => Promise.resolve([{ cwd: repo, state: 'idle', product: true }])
    let ran = false
    const module = profileEditHandlers({
      projects: () => [{ path: repo }],
      profileSet: async (args, stdin) => {
        const run = await profileSet(args, stdin)
        // The read of the attribution follows the move within the same call.
        ran = args.includes('--move') || (ran && args.includes('attribution'))
        return run
      },
      layouts: layoutCache(),
      sessions: () => (ran ? after() : Promise.resolve([])),
      holdWatches: () => Promise.resolve(() => Promise.resolve()),
    })
    expect(await move(module, 'silent')).toMatchObject({ status: 'moved', productOpened: true })
    after = () => Promise.resolve([{ cwd: join(scratch, 'elsewhere'), state: 'idle', product: true }])
    expect(await move(module, 'full')).not.toHaveProperty('productOpened')
    after = () => Promise.reject(new Error('no registry'))
    const last = await move(module, 'silent')
    expect(last).toMatchObject({ status: 'moved' })
    expect(last).not.toHaveProperty('productOpened')
  })

  it('while the files move nothing reads as idle for "Restart when idle"; after the move, a failed one too, it does', async () => {
    const quiet = (): boolean => idle({ sessions: () => [], autopilot: () => [] })
    const seen: boolean[] = []
    let answer: () => Promise<Run> = () => Promise.resolve({ code: 1, stdout: JSON.stringify({ ok: false, errors: [{ path: '', message: 'no' }] }), stderr: '' })
    let watches: () => Promise<() => Promise<void>> = () => Promise.resolve(() => Promise.resolve())
    const module = profileEditHandlers({
      projects: () => [{ path: repo }],
      profileSet: (args, stdin) => {
        if (!args.includes('--move')) return profileSet(args, stdin)
        seen.push(quiet())
        return answer()
      },
      layouts: layoutCache(),
      sessions: () => Promise.resolve([]),
      holdWatches: () => watches(),
    })
    expect(quiet()).toBe(true)
    expect(await move(module, 'silent')).toEqual({ status: 'refused', reason: 'no' })
    expect([seen, quiet()]).toEqual([[false], true])
    answer = () => Promise.reject(new Error('did not start'))
    await expect(move(module, 'silent')).rejects.toThrow('did not start')
    expect(quiet()).toBe(true)
    watches = () => Promise.reject(new Error('no watch'))
    await expect(move(module, 'silent')).rejects.toThrow('no watch')
    expect([seen, quiet()]).toEqual([[false, false], true])
  })

  it('a move cut off inside git is answered as refused, not as one to put right by hand', async () => {
    const said = 'git rm of the moved files failed: ended by SIGTERM; the move was interrupted'
    const module = profileEditHandlers({
      projects: () => [{ path: repo }],
      profileSet: (args, stdin) => (args.includes('--move') ? Promise.resolve({ code: 1, stdout: JSON.stringify({ ok: false, errors: [{ path: '', message: said }], interrupted: true }), stderr: '' }) : profileSet(args, stdin)),
      layouts: layoutCache(),
      sessions: () => Promise.resolve([]),
      holdWatches: () => Promise.resolve(() => Promise.resolve()),
    })
    expect(await move(module, 'silent')).toEqual({ status: 'refused', reason: said })
  })

  it('the live Sessions of the app come with the number of their background tasks and whether they are Product Sessions', () => {
    const tasks: Record<string, number> = { a: 0, b: 2 }
    const registry = {
      list: () => Object.keys(tasks).map((id) => ({ sessionId: id, sdkSessionId: null, cwd: `/w/${id}`, state: 'idle' })),
      get: (id: string) => ({ kind: id === 'a' ? 'product' : undefined, backgroundTasks: () => Array.from({ length: tasks[id]! }) }),
    }
    expect(moveSessionsOf(registry as never)).toEqual([
      { cwd: '/w/a', state: 'idle', backgroundTasks: 0, product: true },
      { cwd: '/w/b', state: 'idle', backgroundTasks: 2, product: false },
    ])
  })

  it('a Product Session of either Vendor is known as one from its launch in the real registry, before its agent has started', () => {
    const never = { start: () => new Promise<never>(() => undefined), resume: () => new Promise<never>(() => undefined) }
    const registry = new SessionRegistry({ sessionsOf: () => never })
    for (const [cwd, vendor, kind] of [['/w/plain', 'claude', undefined], ['/w/claude', 'claude', 'product'], ['/w/codex', 'codex', 'product']] as const)
      registry.start(cwd, undefined, () => undefined, undefined, { unattended: false, ...(kind === undefined ? {} : { kind }) }, undefined, vendor)
    expect(moveSessionsOf(registry).map(({ cwd, product }) => [cwd, product])).toEqual([['/w/plain', false], ['/w/claude', true], ['/w/codex', true]])
    registry.closeAll()
  })

  it('uncommitted changes and an open PR of a ticket are refused with the reason; nothing changes', async () => {
    const module = handlers()
    const before = profileText()
    writeFileSync(join(repo, 'HANDOFF.md'), '# edited\n')
    const dirty = (await move(module, 'silent')) as { status: string; reason: string }
    expect(dirty.status).toBe('refused')
    expect(dirty.reason).toContain('the repository has uncommitted changes')
    git(repo, 'checkout', '-q', '--', 'HANDOFF.md')

    ghAnswer = JSON.stringify([{ number: 41, headRefName: 'epic-a/01' }])
    const open = (await move(module, 'silent')) as { status: string; reason: string }
    expect(open.status).toBe('refused')
    expect(open.reason).toContain('#41 (epic-a/01)')

    expect(profileText()).toBe(before)
    expect(count(repo)).toBe(1)
    expect(existsSync(workflow)).toBe(false)
    expect(has(repo)).toEqual([true, true, true, true])
  })

  it('workflow files git ignores in the repository are refused by name before any write', async () => {
    const module = handlers()
    ignore(repo, '/.scratch/\n', ['.scratch'])
    const before = profileText()
    const refused = (await move(module, 'silent')) as { status: string; reason: string }
    expect(refused.status).toBe('refused')
    expect(refused.reason).toContain('git ignores workflow files in the repository')
    expect(refused.reason).toContain('(.scratch/epic-a/issues/01-one.md, .scratch/epic-a/spec.md)')
    expect(refused.reason).toContain('git add -f')
    expect(refused.reason).not.toContain('git lists no file')
    expect(refused.reason).toContain('nothing moved')
    expect(profileText()).toBe(before)
    expect(count(repo)).toBe(2)
    expect(existsSync(workflow)).toBe(false)
    expect(has(repo)).toEqual([true, true, true, true])

    // As the refusal says: in git by force, they move.
    git(repo, 'add', '-f', '--', '.scratch')
    git(repo, 'commit', '-q', '-m', 'track')
    expect(await move(module, 'silent')).toMatchObject({ status: 'moved', files: 4 })
    expect(has(workflow)).toEqual([true, true, true, true])
  })

  it('ignored pictures beside a tracked Ticket are refused too: five by name and the number of the rest', async () => {
    mkdirSync(join(repo, '.scratch/epic-a/evidence'))
    for (const n of [1, 2, 3, 4, 5, 6, 7]) writeFileSync(join(repo, `.scratch/epic-a/evidence/0${String(n)}.png`), 'png')
    // Ignored outside the workflow paths: none of the move's business.
    writeFileSync(join(repo, 'src', 'x.png'), 'png')
    ignore(repo, '*.png\n')
    const refused = (await move(handlers(), 'silent')) as { status: string; reason: string }
    expect(refused.status).toBe('refused')
    expect(refused.reason).toContain('.scratch/epic-a/evidence/05.png and 2 more)')
    expect(refused.reason).not.toContain('06.png')
    expect(refused.reason).not.toContain('x.png')
    expect(existsSync(workflow)).toBe(false)
  })

  it('a file ignored by .git/info/exclude, in the Product Session folder too, is named like any other', async () => {
    mkdirSync(join(repo, 'docs/product'))
    writeFileSync(join(repo, 'docs/product/draft.txt'), 'draft')
    writeFileSync(join(repo, '.scratch/epic-a/note.txt'), 'note')
    mkdirSync(join(repo, '.git/info'), { recursive: true })
    writeFileSync(join(repo, '.git/info/exclude'), '*.txt\n')
    const refused = (await move(handlers(), 'silent')) as { status: string; reason: string }
    expect(refused.status).toBe('refused')
    expect(refused.reason).toContain('(.scratch/epic-a/note.txt, docs/product/draft.txt)')
  })

  it('an ignored repository inside the Tickets folder is to be taken out: git add -f would not add it', async () => {
    const clone = join(repo, '.scratch/clone')
    mkdirSync(clone)
    git(clone, 'init', '-q')
    writeFileSync(join(clone, 'a.txt'), 'theirs')
    ignore(repo, '/.scratch/clone/\n')
    const refused = (await move(handlers(), 'silent')) as { status: string; reason: string }
    expect(refused.status).toBe('refused')
    expect(refused.reason).toContain('(.scratch/clone/): take these folders out of there')
    expect(refused.reason).not.toContain('git add -f')
  })

  it('a workflow path behind a link git ignores is refused by name', async () => {
    git(repo, 'rm', '-r', '-q', '--', 'docs')
    mkdirSync(join(scratch, 'elsewhere/adr'), { recursive: true })
    writeFileSync(join(scratch, 'elsewhere/adr/0001-a.md'), '# a\n')
    symlinkSync(join(scratch, 'elsewhere'), join(repo, 'docs'), 'junction')
    ignore(repo, '/docs\n')
    const refused = (await move(handlers(), 'silent')) as { status: string; reason: string }
    expect(refused.status).toBe('refused')
    // git on Windows walks into a junction and lists the file as ignored; a symbolic link hides it.
    expect(refused.reason).toContain(process.platform === 'win32' ? '(docs/adr/0001-a.md)' : 'git lists no file under docs/adr in the repository')
    expect(existsSync(workflow)).toBe(false)
  })

  it('a workflow path whose name in git differs in case is refused where the disk takes both for one', async () => {
    git(repo, 'mv', 'docs/adr', 'docs/other')
    git(repo, 'mv', 'docs/other', 'docs/ADR')
    git(repo, 'commit', '-q', '-m', 'case')
    // On a case-sensitive disk there is no docs/adr at all, and nothing of it to leave behind.
    const sameFolder = existsSync(join(repo, 'docs/adr'))
    const answer = await move(handlers(), 'silent')
    if (sameFolder) expect((answer as { reason: string }).reason).toContain('git lists no file under docs/adr in the repository')
    else expect(answer).toMatchObject({ status: 'moved', files: 3 })
  })

  it('files the Workflow folder ignores stop the move back to Full mode the same way', async () => {
    const module = handlers()
    expect(await move(module, 'silent')).toMatchObject({ status: 'moved' })
    ignore(workflow, '*.log\n')
    writeFileSync(join(workflow, '.scratch/epic-a/run.log'), 'log')
    const refused = (await move(module, 'full')) as { status: string; reason: string }
    expect(refused.status).toBe('refused')
    expect(refused.reason).toContain('git ignores workflow files in the Workflow folder')
    expect(refused.reason).toContain('(.scratch/epic-a/run.log)')
    expect(profileField('mode')).toBe('silent')
    expect(has(workflow)).toEqual([true, true, true, true])
    expect(has(repo)).toEqual([false, false, false, false])
  })

  it.each([['ignored', '.DS_Store\nThumbs.db\n'], ['untracked', '']])('system files (%s) stop no move and take no place, and stay where they were', async (_kind, lines) => {
    const module = handlers()
    ignore(repo, lines)
    writeFileSync(join(repo, '.scratch/.DS_Store'), 'finder')
    writeFileSync(join(repo, 'docs/adr/Thumbs.db'), 'explorer')
    expect(await move(module, 'silent')).toMatchObject({ status: 'moved', files: 4 })
    writeFileSync(join(workflow, '.scratch/epic-a/Desktop.ini'), 'explorer')
    expect(await move(module, 'full')).toMatchObject({ status: 'moved', files: 4 })
    expect(has(repo)).toEqual([true, true, true, true])
    expect(git(repo, 'ls-files', '--', '.scratch', 'docs').trim().split('\n')).toEqual(['.scratch/epic-a/issues/01-one.md', '.scratch/epic-a/spec.md', 'docs/adr/0001-a.md'])
    expect(readFileSync(join(repo, '.scratch/.DS_Store'), 'utf8')).toBe('finder')
    expect(readFileSync(join(workflow, '.scratch/epic-a/Desktop.ini'), 'utf8')).toBe('explorer')
    // And there once more, over the Desktop.ini left in the Workflow folder, which stays out of the commit.
    expect(await move(module, 'silent')).toMatchObject({ status: 'moved', files: 4 })
    expect(git(workflow, 'ls-files').toLowerCase()).not.toContain('desktop.ini')
  })

  it('a tracked system file moves with the rest, but not over one that stands there', async () => {
    const module = handlers()
    // docs/adr holds nothing else that git tracks.
    git(repo, 'rm', '-q', '--', 'docs/adr/0001-a.md')
    mkdirSync(join(repo, 'docs/adr'), { recursive: true })
    writeFileSync(join(repo, 'docs/adr/.DS_Store'), 'tracked')
    git(repo, 'add', '-f', '-A')
    git(repo, 'commit', '-q', '-m', 'finder')
    expect(await move(module, 'silent')).toMatchObject({ status: 'moved', files: 4 })
    expect(git(workflow, 'ls-files', '--', 'docs').trim()).toBe('docs/adr/.DS_Store')

    mkdirSync(join(repo, 'docs/adr'), { recursive: true })
    writeFileSync(join(repo, 'docs/adr/.DS_Store'), 'theirs')
    const refused = (await move(module, 'full')) as { status: string; reason: string }
    expect(refused.status).toBe('refused')
    expect(refused.reason).toContain('docs/adr/.DS_Store is already in the repository')
    expect(readFileSync(join(repo, 'docs/adr/.DS_Store'), 'utf8')).toBe('theirs')
  })

  it('a tracked system file is added by its literal name, not one that stood where the name reads as a pattern', async () => {
    for (const dir of ['[x]', 'x']) mkdirSync(join(repo, '.scratch', dir))
    writeFileSync(join(repo, '.scratch/[x]/.DS_Store'), 'tracked')
    git(repo, 'add', '-f', '-A')
    git(repo, 'commit', '-q', '-m', 'finder')
    mkdirSync(join(workflow, '.scratch/x'), { recursive: true })
    writeFileSync(join(workflow, '.scratch/x/.DS_Store'), 'theirs')
    expect(await move(handlers(), 'silent')).toMatchObject({ status: 'moved', files: 5 })
    expect(git(workflow, 'ls-files').split('\n').filter((file) => file.endsWith('.DS_Store'))).toEqual(['.scratch/[x]/.DS_Store'])
  })

  it('an edit of a tracked system file is an uncommitted change like any other', async () => {
    writeFileSync(join(repo, '.scratch/.DS_Store'), 'tracked')
    git(repo, 'add', '-f', '-A')
    git(repo, 'commit', '-q', '-m', 'finder')
    writeFileSync(join(repo, '.scratch/.DS_Store'), 'edited')
    const refused = (await move(handlers(), 'silent')) as { status: string; reason: string }
    expect(refused.status).toBe('refused')
    expect(refused.reason).toContain('the repository has uncommitted changes')
  })

  it.each(['an empty folder', 'nowhere'])('a link at the new place is taken, even when it leads to %s', async (where) => {
    const module = handlers()
    expect(await move(module, 'silent')).toMatchObject({ status: 'moved' })
    ignore(repo, '/.scratch\n')
    if (where !== 'nowhere') mkdirSync(join(scratch, 'elsewhere'))
    symlinkSync(join(scratch, 'elsewhere'), join(repo, '.scratch'), 'junction')
    const refused = (await move(module, 'full')) as { status: string; reason: string }
    expect(refused.status).toBe('refused')
    expect(refused.reason).toContain('.scratch is already in the repository')
    if (where === 'nowhere') expect(existsSync(join(scratch, 'elsewhere'))).toBe(false)
    else expect(readdirSync(join(scratch, 'elsewhere'))).toEqual([])
  })

  it('a folder with a .DS_Store and a file deeper in it is still a taken place', async () => {
    const module = handlers()
    expect(await move(module, 'silent')).toMatchObject({ status: 'moved' })
    mkdirSync(join(repo, '.scratch/epic-b'), { recursive: true })
    writeFileSync(join(repo, '.scratch/.DS_Store'), 'finder')
    writeFileSync(join(repo, '.scratch/epic-b/notes.log'), 'mine')
    ignore(repo, '.DS_Store\n*.log\n')
    const refused = (await move(module, 'full')) as { status: string; reason: string }
    expect(refused.status).toBe('refused')
    expect(refused.reason).toContain('.scratch is already in the repository')
    expect(has(workflow)).toEqual([true, true, true, true])
  })

  it.each(['copy', 'to-commit', 'from-commit', 'profile'])('a failure at %s over a .DS_Store on both sides puts both back and keeps the two files', async (step) => {
    const module = handlers()
    ignore(repo, '.DS_Store\n')
    writeFileSync(join(repo, '.scratch/.DS_Store'), 'finder')
    // A Workflow folder nothing stands in but a .DS_Store is a new one.
    mkdirSync(workflow)
    writeFileSync(join(workflow, '.DS_Store'), 'finder')
    failAt = step
    const failed = (await move(module, 'silent')) as { status: string; reason: string }
    expect(failed.status).toBe('refused')
    expect(failed.reason).toMatch(/rolled back(?!, except)/u)
    expect(readdirSync(workflow)).toEqual(['.DS_Store'])
    expect(has(repo)).toEqual([true, true, true, true])

    failAt = ''
    expect(await move(module, 'silent')).toMatchObject({ status: 'moved', recovered: null })
    expect(git(workflow, 'ls-files').trim().split('\n')).toHaveLength(4)
    const before = [count(repo), count(workflow)]
    failAt = step
    expect(((await move(module, 'full')) as { reason: string }).reason).toMatch(/rolled back(?!, except)/u)
    expect([count(repo), count(workflow)]).toEqual(before)
    expect(has(repo)).toEqual([false, false, false, false])
    expect(has(workflow)).toEqual([true, true, true, true])
    expect(git(repo, 'status', '--porcelain')).toBe('')
    expect(readFileSync(join(repo, '.scratch/.DS_Store'), 'utf8')).toBe('finder')
  })

  it('a failure half-way leaves both sides and the Profile as they were', async () => {
    const module = handlers()
    const before = profileText()
    failAt = 'from-commit'
    const failed = (await move(module, 'silent')) as { status: string; reason: string }
    expect(failed.status).toBe('refused')
    expect(failed.reason).toContain('rolled back')
    expect(profileText()).toBe(before)
    expect(count(repo)).toBe(1)
    expect(git(repo, 'status', '--porcelain')).toBe('')
    expect(has(repo)).toEqual([true, true, true, true])
    expect(existsSync(workflow)).toBe(false)
    expect(holds).toEqual([`hold ${repo}`, `watch again ${repo}`])
  })

  it('a stopped move shows on the read; a rollback that left something is a failure with what is left, not a refusal', async () => {
    writeFileSync(join(harnessHome, 'projects', 'demo', '.move-in-progress.json'), '{}\n')
    expect((await read(handlers())).interrupted).toBe(true)
    const left = ['taking back the commit in /x: git reset --keep failed']
    const answer = { code: 1, stdout: JSON.stringify({ ok: false, errors: [{ path: '', message: 'failed at to-commit; the move could not be put back: …' }], leftover: left }), stderr: '' }
    const module = profileEditHandlers({
      projects: () => [{ path: repo }],
      profileSet: (args, stdin) => (args.includes('--move') ? Promise.resolve(answer) : profileSet(args, stdin)),
      layouts: layoutCache(),
      sessions: () => Promise.resolve([]),
      holdWatches: () => Promise.resolve(() => Promise.resolve()),
    })
    expect(await move(module, 'silent')).toEqual({ status: 'failed', reason: 'failed at to-commit; the move could not be put back: …', left })
  })

  it('a stranger fingerprint of mode and folder is a conflict, and nothing moves', async () => {
    const module = handlers()
    const result = await call(module, 'profileEdit.move', { root: repo, to: 'silent', folder: null, expected: `sha256:${'0'.repeat(64)}` })
    expect(result).toEqual({ status: 'conflict' })
    expect(has(repo)).toEqual([true, true, true, true])
  })

  it('the real Tickets and documents watches follow the files to the Workflow folder and back', async () => {
    const workflowHub = new WorkflowHub({ claudeHome: join(scratch, 'home', '.claude'), env: () => Promise.resolve(harnessEnv()), run: epicStatus, layout: (root) => readLayout(root) })
    const states: DocsState[] = []
    const docsHub = new DocsHub({ debounceMs: 20, onState: (state) => void states.push(state) })
    try {
      const layouts = layoutCache()
      const module = profileEditHandlers({
        projects: () => [{ path: repo }],
        profileSet,
        layouts,
        sessions: () => Promise.resolve([]),
        holdWatches: (root) => holdProjectWatches({ workflowHub, docsHub, docsSource: (at) => docsSource(at, layouts) }, root, ['p1']),
      })
      const ticketsSeen: number[][] = []
      const first = await workflowHub.open(repo, { id: 'window', send: (delta) => void ticketsSeen.push(delta.tickets.map((ticket) => ticket.num)) })
      expect(first.tickets.map((ticket) => ticket.num)).toEqual([1])
      const opened = await docsHub.open('p1', (await docsSource(repo, layouts)).root, { id: 'window', send: () => undefined })
      expect(opened.adrs.map((adr) => adr.number)).toEqual(['0001'])
      // The cache answers Full mode until the move forgets it.
      expect((await layouts.get(repo)).mode).toBe('full')

      expect(await move(module, 'silent')).toMatchObject({ status: 'moved', mode: 'silent' })
      expect((await layouts.get(repo)).mode).toBe('silent')
      expect((await workflowHub.model(repo))?.tickets.map((ticket) => ticket.num)).toEqual([1])
      await until('the documents state of the Workflow folder', () => states.at(-1)?.handoff !== null && states.at(-1)?.adrs.length === 1)

      // A change in the Workflow folder reaches both watches: they watch it now, not the repository.
      mkdirSync(join(workflow, '.scratch', 'epic-a', 'issues'), { recursive: true })
      writeFileSync(join(workflow, '.scratch', 'epic-a', 'issues', '02-two.md'), '# 02 — two\n\nStatus: open\n')
      writeFileSync(join(workflow, 'docs', 'adr', '0002-b.md'), '# 0002 — b\n')
      await until('the new Ticket from the Workflow folder', () => ticketsSeen.some((nums) => nums.includes(2)))
      await until('the new ADR from the Workflow folder', () => states.at(-1)?.adrs.length === 2)
      git(workflow, 'add', '-A')
      git(workflow, 'commit', '-q', '-m', 'two more')

      expect(await move(module, 'full')).toMatchObject({ status: 'moved', mode: 'full', files: 6 })
      writeFileSync(join(repo, 'docs', 'adr', '0003-c.md'), '# 0003 — c\n')
      await until('the documents state of the repository again', () => states.at(-1)?.adrs.length === 3)
      expect((await workflowHub.model(repo))?.tickets.map((ticket) => ticket.num)).toEqual([1, 2])
    } finally {
      await Promise.all([workflowHub.closeAll(), docsHub.closeAll()])
    }
  })
})

// ── the main branch the window shows in Full mode, and the unsaved edits over it (worfy-polish ticket 416) ───────

const TICKET_ONE = '.scratch/epic-a/issues/01-one.md'
const ticket = (num: string, status: string, result = ''): string => `# ${num} — Ticket ${num}\n\nType: task\nStatus: ${status}\nBlocked by: None\n\n## Result\n\n${result}\n`

/** `origin` is a bare repository on this disk; the Project's checkout is on main and in step with it. */
function withOrigin(): string {
  const origin = join(scratch, 'origin.git')
  writeFileSync(join(repo, TICKET_ONE), ticket('01', 'open'))
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'ticket 01')
  git(repo, 'branch', '-M', 'main')
  git(scratch, 'init', '-q', '--bare', origin)
  git(repo, 'remote', 'set-url', 'origin', origin)
  git(repo, 'push', '-q', '-u', 'origin', 'main')
  return origin
}

/** The Tickets a window opened now shows of the Project. */
async function shownNow(): Promise<string[]> {
  const hub = new WorkflowHub({ claudeHome: join(scratch, 'home', '.claude'), env: () => Promise.resolve(harnessEnv()), run: epicStatus, layout: readLayout })
  try {
    return (await hub.open(repo, { id: 'window', send: () => undefined })).tickets.map((one) => `${String(one.num)} ${one.state}`)
  } finally {
    await hub.closeAll()
  }
}

describe('profileEdit.move and the main branch Full mode shows', () => {
  it('a checkout behind origin/main is refused before any write, the window shows what it did; after the pull the Tickets move', async () => {
    const other = join(scratch, 'other')
    git(scratch, 'clone', '-q', withOrigin(), other)
    writeFileSync(join(other, TICKET_ONE), ticket('01', 'done 2026-12-24T10:00Z', 'The result of 01.'))
    writeFileSync(join(other, '.scratch/epic-a/issues/02-two.md'), ticket('02', 'open'))
    git(other, 'add', '-A')
    git(other, 'commit', '-q', '-m', 'merge of 01')
    git(other, 'push', '-q', 'origin', 'main')
    git(repo, 'fetch', '-q', 'origin')
    const before = [profileText(), count(repo), await shownNow()]
    expect(before[2]).toEqual(['1 done', '2 open'])

    const refused = (await move(handlers(), 'silent')) as { status: string; reason: string }
    expect(refused.status).toBe('refused')
    expect(refused.reason).toContain("the repository's folder is behind origin/main: 2 workflow files have")
    expect(refused.reason).toContain('nothing moved')
    expect([profileText(), count(repo), await shownNow()]).toEqual(before)
    expect(existsSync(workflow)).toBe(false)
    expect(git(repo, 'status', '--porcelain')).toBe('')

    git(repo, 'pull', '-q', '--ff-only', 'origin', 'main')
    expect(await move(handlers(), 'silent')).toMatchObject({ status: 'moved', files: 5 })
    expect(await shownNow()).toEqual(['1 done', '2 open'])
  })

  it('back to Full mode: the answer names the branch of the commit and the main branch that lacks it, until it is pushed', async () => {
    withOrigin()
    expect(await move(handlers(), 'silent')).toMatchObject({ status: 'moved', notInMain: null })
    git(repo, 'push', '-q', 'origin', 'main')
    git(repo, 'checkout', '-q', '-b', 'back')
    expect(await move(handlers(), 'full')).toMatchObject({ status: 'moved', notInMain: { branch: 'back', main: 'origin/main' } })
    expect(await shownNow()).toEqual([])
    git(repo, 'push', '-q', 'origin', 'back:main')
    expect(await shownNow()).toEqual(['1 open'])
  })

  it('a move with no file to commit has nothing main lacks, and one to Full mode does not ask for the newest main', async () => {
    const other = join(scratch, 'other')
    const origin = withOrigin()
    git(repo, 'rm', '-r', '-q', '--', ...WORKFLOW_FILES)
    git(repo, 'commit', '-q', '-m', 'none')
    git(repo, 'push', '-q', 'origin', 'main')
    expect(await move(handlers(), 'silent')).toMatchObject({ status: 'moved', files: 0 })
    git(scratch, 'clone', '-q', origin, other)
    writeFileSync(join(other, 'HANDOFF.md'), '# theirs\n')
    git(other, 'add', '-A')
    git(other, 'commit', '-q', '-m', 'theirs')
    git(other, 'push', '-q', 'origin', 'main')
    git(repo, 'fetch', '-q', 'origin')
    expect(await move(handlers(), 'full')).toMatchObject({ status: 'moved', files: 0, notInMain: null })
  })

  it('local-green on main: the window shows the folder, so the Tickets are there at once and the answer says nothing', async () => {
    withOrigin()
    writeFileSync(profileJson, `${JSON.stringify({ ...PROFILE, workflow: { folder: null, finish: 'local-green' } }, null, 2)}\n`)
    expect(await move(handlers(), 'silent')).toMatchObject({ status: 'moved' })
    expect(await move(handlers(), 'full')).toMatchObject({ status: 'moved', notInMain: null })
    expect(await shownNow()).toEqual(['1 open'])
  })

  it('an edit of the Epic overview not in main refuses the move and stays; once main has its text the files move', async () => {
    withOrigin()
    const dataDir = join(scratch, 'data')
    const own = join(dataDir, 'demo-00000001')
    mkdirSync(own, { recursive: true })
    writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: 'demo-00000001', name: 'demo', path: repo }], activeId: 'demo-00000001' }))
    const given = process.env.WORFY_DATA_DIR
    process.env.WORFY_DATA_DIR = dataDir
    // The app's own stores, over that data folder.
    vi.resetModules()
    const fresh = await import('../../src/main/ipc/profile-edit')
    const { epicEditHandlers } = await import('../../src/main/ipc/epic-edit')
    const { readMaterial } = await import('../../src/main/ipc/epic')
    try {
      const deps = { layout: readLayout, model: () => Promise.resolve(null), home: join(scratch, 'home') }
      const file = join(repo, TICKET_ONE)
      const { version } = await readMaterial(repo, file, deps, 'epic-a', own)
      const edit = epicEditHandlers(deps).find((entry) => entry.channel.name === 'epic.edit')!
      await edit.handle({ projectId: 'demo-00000001', epic: 'epic-a', path: file, version, heading: '## Result', text: '## Result\n\nTyped.\n' } as never, {} as never)
      const kept = readFileSync(join(own, 'epic-edits.json'), 'utf8')
      expect(kept).toContain('Typed.')
      const before = [profileText(), count(repo)]

      const app = (): Handlers =>
        fresh.profileEditHandlers({ projects: () => [{ path: repo }], profileSet, layouts: layoutCache(), sessions: () => Promise.resolve([]), holdWatches: () => Promise.resolve(() => Promise.resolve()) })
      const refused = (await move(app(), 'silent')) as { status: string; reason: string }
      expect(refused.status).toBe('refused')
      expect(refused.reason).toContain('1 unsaved edit of an Epic is not in the main branch')
      expect(refused.reason).toContain(`${TICKET_ONE}. The Epic overview shows it. Save it there and wait for the merge, or Undo it, then move the files`)
      expect(moves).toEqual([])
      expect([profileText(), count(repo)]).toEqual(before)
      expect(existsSync(workflow)).toBe(false)

      writeFileSync(file, ticket('01', 'open', 'Typed.').replace(/\n+$/u, '\n'))
      git(repo, 'commit', '-q', '-a', '-m', 'the edit')
      git(repo, 'push', '-q', 'origin', 'main')
      expect(await move(app(), 'silent')).toMatchObject({ status: 'moved' })
      expect(readFileSync(join(own, 'epic-edits.json'), 'utf8')).toBe(kept)
      // Silent mode keeps no edit over main: what is left in the data folder holds nothing back.
      expect(await move(app(), 'full')).toMatchObject({ status: 'moved' })
    } finally {
      process.env.WORFY_DATA_DIR = given
    }
  })

  it('the edits of a Project the list keeps by a path through a link are found too', async () => {
    const dataDir = join(scratch, 'data')
    const own = join(dataDir, 'demo-00000001')
    mkdirSync(own, { recursive: true })
    symlinkSync(repo, join(scratch, 'alias'), 'junction')
    writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: 'demo-00000001', name: 'demo', path: join(scratch, 'alias') }], activeId: null }))
    writeFileSync(join(own, 'epic-edits.json'), JSON.stringify({ edits: [{ path: join(repo, TICKET_ONE), repoPath: TICKET_ONE, base: '0'.repeat(40), text: 'mine\n', at: '2026-12-25T00:00:00.000Z' }], kept: [] }))
    const given = process.env.WORFY_DATA_DIR
    process.env.WORFY_DATA_DIR = dataDir
    vi.resetModules()
    try {
      const { profileEditHandlers: ofApp } = await import('../../src/main/ipc/profile-edit')
      const app = ofApp({ projects: () => [{ path: join(scratch, 'alias') }], profileSet, layouts: layoutCache(), sessions: () => Promise.resolve([]), holdWatches: () => Promise.resolve(() => Promise.resolve()) })
      expect(((await move(app, 'silent')) as { reason: string }).reason).toContain('1 unsaved edit of an Epic is not in the main branch')
    } finally {
      process.env.WORFY_DATA_DIR = given
    }
  })

  describe('an unsaved edit and what main had since', () => {
    const LOCAL = { ...PROFILE, workflow: { folder: null, finish: 'local-green' } }
    const own = (): string => join(scratch, 'data', 'demo-00000001')
    const deps = { layout: readLayout, model: () => Promise.resolve(null), home: '' }
    const blob = (text: string): string => execFileSync('git', ['hash-object', '--stdin'], { cwd: repo, input: text, encoding: 'utf8' }).trim()
    const save = (text: string): void => {
      writeFileSync(join(repo, TICKET_ONE), text)
      git(repo, 'commit', '-q', '-a', '-m', `ticket 01, commit ${count(repo)}`)
      git(repo, 'push', '-q', 'origin', 'HEAD:main')
    }
    const keep = (...edits: { file: string; base: string; text: string }[]): void =>
      writeFileSync(join(own(), 'epic-edits.json'), JSON.stringify({ edits: edits.map(({ file, base, text }) => ({ path: join(repo, file), repoPath: file, base: blob(base), text, at: '2026-12-25T00:00:00.000Z' })), kept: [] }))
    const [first, second, third] = [ticket('01', 'open'), ticket('01', 'open', 'Typed.'), ticket('01', 'done', 'Typed.')]
    let given: string | undefined

    /** The move and the overview's own handlers over the data folder of the test, as the app wires them. */
    async function app(): Promise<{ toSilent: () => Promise<{ status: string; reason: string }>; call: (name: string, extra?: object) => Promise<unknown> }> {
      vi.resetModules()
      const { profileEditHandlers: ofApp } = await import('../../src/main/ipc/profile-edit')
      const { epicEditHandlers } = await import('../../src/main/ipc/epic-edit')
      const { readMaterial } = await import('../../src/main/ipc/epic')
      const module = ofApp({ projects: () => [{ path: repo }], profileSet, layouts: layoutCache(), sessions: () => Promise.resolve([]), holdWatches: () => Promise.resolve(() => Promise.resolve()) })
      const path = join(repo, TICKET_ONE)
      return {
        toSilent: async () => (await move(module, 'silent')) as { status: string; reason: string },
        call: async (name, extra = {}) => {
          const { version } = await readMaterial(repo, path, deps, 'epic-a', own())
          return epicEditHandlers(deps).find((entry) => entry.channel.name === name)!.handle({ projectId: 'demo-00000001', epic: 'epic-a', path, version, ...extra } as never, {} as never)
        },
      }
    }
    /** Runs the command the reason names in the repository, as a person would. */
    const runNamed = (reason: string): void => {
      const command = /Run git (.+?) in the repository/u.exec(reason)?.[1]
      if (command === undefined) throw new Error(`no command in: ${reason}`)
      git(repo, ...command.split(' '))
    }

    beforeEach(() => {
      withOrigin()
      mkdirSync(own(), { recursive: true })
      writeFileSync(join(scratch, 'data', 'projects.json'), JSON.stringify({ projects: [{ id: 'demo-00000001', name: 'demo', path: repo }], activeId: 'demo-00000001' }))
      given = process.env.WORFY_DATA_DIR
      process.env.WORFY_DATA_DIR = join(scratch, 'data')
    })
    afterEach(() => {
      if (given === undefined) delete process.env.WORFY_DATA_DIR
      else process.env.WORFY_DATA_DIR = given
    })

    it.each([['pr-green-ci', PROFILE], ['local-green, the folder read in place of main', LOCAL]])('merged and changed again in main since, it stops nothing (%s)', async (_name, profile) => {
      writeFileSync(profileJson, `${JSON.stringify(profile, null, 2)}\n`)
      save(second)
      save(third)
      keep({ file: TICKET_ONE, base: first, text: second })
      expect(await (await app()).toSilent()).toMatchObject({ status: 'moved' })
    })

    it('back to a text main had before the version it was made on, it is not in main', async () => {
      save(second)
      save(third)
      keep({ file: TICKET_ONE, base: second, text: first })
      expect(await (await app()).toSilent()).toMatchObject({ status: 'refused', reason: expect.stringContaining(TICKET_ONE) as string })
    })

    it('local-green on main: the reason names the command after which the overview shows it; Undo there, and the files move', async () => {
      writeFileSync(profileJson, `${JSON.stringify(LOCAL, null, 2)}\n`)
      const { toSilent, call } = await app()
      git(repo, 'checkout', '-q', '--detach')
      await call('epic.edit', { heading: '## Result', text: '## Result\n\nMine.\n' })
      git(repo, 'checkout', '-q', 'main')
      const { status, reason } = await toSilent()
      expect(status).toBe('refused')
      expect(reason).toContain(`${TICKET_ONE}. Run git checkout --detach in the repository: the Epic overview then shows it.`)
      expect(reason).toContain('or Undo it, then check your branch out again and move the files')
      runNamed(reason)
      await call('epic.undo')
      git(repo, 'checkout', '-q', 'main')
      expect(await toSilent()).toMatchObject({ status: 'moved' })
    })

    it('no main branch found: the reason names the fetch that brings it', async () => {
      const { toSilent, call } = await app()
      await call('epic.edit', { heading: '## Result', text: '## Result\n\nMine.\n' })
      git(repo, 'update-ref', '-d', 'refs/remotes/origin/main')
      const { reason } = await toSilent()
      expect(reason).toContain('Run git fetch origin in the repository')
      expect(reason).not.toContain('check your branch out')
      runNamed(reason)
      await call('epic.undo')
      expect(await toSilent()).toMatchObject({ status: 'moved' })
    })

    it('local-green without a local main: the reason names the command that makes it', async () => {
      writeFileSync(profileJson, `${JSON.stringify(LOCAL, null, 2)}\n`)
      keep({ file: TICKET_ONE, base: first, text: second })
      git(repo, 'checkout', '-q', '-b', 'mine')
      git(repo, 'branch', '-D', 'main')
      const { toSilent } = await app()
      runNamed((await toSilent()).reason)
      expect((await toSilent()).reason).toContain('The Epic overview shows it.')
    })

    it('local-green in a repository on `master` whose Profile names no branch: both commands are about master (worfy-polish ticket 509)', async () => {
      writeFileSync(profileJson, `${JSON.stringify(LOCAL, null, 2)}\n`)
      keep({ file: TICKET_ONE, base: first, text: second })
      git(repo, 'branch', '-m', 'main', 'master')
      const { toSilent } = await app()
      const onMaster = (await toSilent()).reason
      expect(onMaster).toContain('Run git checkout --detach in the repository')
      git(repo, 'checkout', '-q', '-b', 'mine')
      git(repo, 'branch', '-D', 'master')
      git(repo, 'update-ref', 'refs/remotes/origin/master', 'mine')
      git(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/master')
      const { reason } = await toSilent()
      expect(reason).toContain('Run git branch master origin/master in the repository')
      runNamed(reason)
      expect((await toSilent()).reason).toContain('The Epic overview shows it.')
    })

    it('local-green with one remote that is not origin and no local main: the command takes the branch from that remote (worfy-polish ticket 509)', async () => {
      writeFileSync(profileJson, `${JSON.stringify(LOCAL, null, 2)}\n`)
      keep({ file: TICKET_ONE, base: first, text: second })
      git(repo, 'checkout', '-q', '-b', 'mine')
      git(repo, 'branch', '-D', 'main')
      git(repo, 'remote', 'rename', 'origin', 'upstream')
      git(repo, 'update-ref', 'refs/remotes/upstream/trunk', 'mine')
      git(repo, 'symbolic-ref', 'refs/remotes/upstream/HEAD', 'refs/remotes/upstream/trunk')
      const { toSilent } = await app()
      const { reason } = await toSilent()
      expect(reason).toContain('Run git branch trunk upstream/trunk in the repository')
      runNamed(reason)
      expect((await toSilent()).reason).toContain('The Epic overview shows it.')
    })

    it('an edit whose file left main has Discard edit; beside others both words stand', async () => {
      keep({ file: '.scratch/epic-a/issues/09-gone.md', base: first, text: second })
      const { toSilent } = await app()
      expect((await toSilent()).reason).toContain('Press Discard edit there, then move the files')
      keep({ file: '.scratch/epic-a/issues/09-gone.md', base: first, text: second }, { file: TICKET_ONE, base: first, text: second })
      expect((await toSilent()).reason).toContain('or Undo them (Discard edit where main no longer has the file), then move the files')
    })

    it('an edit of a file that is not UTF-8 text cannot be sent: the reason names Discard edit (worfy-polish ticket 445)', async () => {
      const latin1 = Buffer.from('# Caf\xe9\n\n## Open\n\nNothing.\n', 'latin1')
      writeFileSync(join(repo, 'notes.md'), latin1)
      git(repo, 'add', '-A')
      git(repo, 'commit', '-q', '-m', 'notes in Latin-1')
      git(repo, 'push', '-q', 'origin', 'HEAD:main')
      const base = execFileSync('git', ['rev-parse', 'HEAD:notes.md'], { cwd: repo, encoding: 'utf8' }).trim()
      const at = '2026-12-25T00:00:00.000Z'
      const damaged = { path: join(repo, 'notes.md'), repoPath: 'notes.md', base, text: latin1.toString('utf8').replace('Nothing.', 'Mine.'), at }
      const whole = { path: join(repo, TICKET_ONE), repoPath: TICKET_ONE, base: blob(first), text: second, at }
      const { toSilent } = await app()
      writeFileSync(join(own(), 'epic-edits.json'), JSON.stringify({ edits: [damaged], kept: [] }))
      expect((await toSilent()).reason).toContain('notes.md. The Epic overview shows it. Press Discard edit there, then move the files')
      writeFileSync(join(own(), 'epic-edits.json'), JSON.stringify({ edits: [damaged, whole], kept: [] }))
      expect((await toSilent()).reason).toContain('or Undo them (Discard edit where the file is not UTF-8 text), then move the files')
      const lost = { ...whole, path: join(repo, 'gone.md'), repoPath: 'gone.md' }
      writeFileSync(join(own(), 'epic-edits.json'), JSON.stringify({ edits: [damaged, whole, lost], kept: [] }))
      expect((await toSilent()).reason).toContain('or Undo them (Discard edit where main no longer has the file or it is not UTF-8 text), then move the files')
    })

    it('local-green on a Ticket branch: what the branch or main carries is not counted; Silent mode and Tickets outside git count nothing', async () => {
      writeFileSync(profileJson, `${JSON.stringify(LOCAL, null, 2)}\n`)
      const { editsNotInMain } = await import('../../src/main/ipc/epic-edit')
      git(repo, 'checkout', '-q', '-b', 'epic-a/01')
      writeFileSync(join(repo, TICKET_ONE), second)
      git(repo, 'commit', '-q', '-a', '-m', 'on the branch')
      git(repo, 'checkout', '-q', 'main')
      writeFileSync(join(repo, 'HANDOFF.md'), 'in main\n')
      writeFileSync(join(repo, 'new.md'), 'new in main\n')
      git(repo, 'add', '-A')
      git(repo, 'commit', '-q', '-m', 'in main')
      git(repo, 'checkout', '-q', 'epic-a/01')
      keep({ file: TICKET_ONE, base: first, text: second }, { file: 'HANDOFF.md', base: 'x', text: 'in main\n' })
      expect((await editsNotInMain(repo, readLayout, own())).files).toEqual([])
      keep({ file: TICKET_ONE, base: first, text: third }, { file: 'new.md', base: 'x', text: 'mine\n' })
      expect((await editsNotInMain(repo, readLayout, own())).files).toEqual([TICKET_ONE, 'new.md'].map((path) => ({ path, gone: false })))
      // Tickets outside the repository are read where they are, with no main branch over them.
      expect((await editsNotInMain(repo, async (root) => ({ ...(await readLayout(root)), ticketsRoot: scratch, finish: 'pr-green-ci' }), own())).files).toEqual([])
      expect((await editsNotInMain(repo, async (root) => ({ ...(await readLayout(root)), mode: 'silent' }), own())).files).toEqual([])
    })
  })

  it('several unsaved edits are counted in the reason, and a move to Full mode does not ask for them', async () => {
    const asked: string[] = []
    const module = profileEditHandlers({
      projects: () => [{ path: repo }],
      profileSet,
      layouts: layoutCache(),
      sessions: () => Promise.resolve([]),
      holdWatches: () => Promise.resolve(() => Promise.resolve()),
      unsavedEdits: (root) => {
        asked.push(root)
        const files = Array.from({ length: asked.length === 1 ? 7 : 0 }, (_, index) => ({ path: `f${index}.md`, gone: false }))
        return Promise.resolve({ files, showWith: null, offBranch: false })
      },
    })
    expect(((await move(module, 'silent')) as { reason: string }).reason).toContain('7 unsaved edits of Epics are not in the main branch, and Silent mode does not show them: f0.md, f1.md, f2.md, f3.md, f4.md and 2 more. The Epic overview shows them. Save them there')
    expect(await move(module, 'silent')).toMatchObject({ status: 'moved' })
    expect(await move(module, 'full')).toMatchObject({ status: 'moved' })
    expect(asked).toEqual([repo, repo])
  })
})

async function until(what: string, ready: () => boolean): Promise<void> {
  for (let tries = 0; !ready(); tries += 1) {
    if (tries > 400) throw new Error(`timed out waiting for ${what}`)
    await new Promise((done) => setTimeout(done, 25))
  }
}
