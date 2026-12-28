// "Remove project…" (worfy-polish ticket 79, src/main/projects/remove.ts): the Project leaves the Harness of
// this Machine through `project-connect --remove`, then worfy's list, and its folders connect again. Real
// git repositories, the real harness/bin/profile and harness/bin/project-connect in a temporary Harness home
// (HOME, HARNESS_HOME and CLAUDE_CONFIG_DIR all in the temporary folder), the real Project list; the
// Orchestrator and the Sessions are stand-ins that note what they were asked. Pinned both ways: what goes
// (the Profile, its gate registry entries, its runs folder) and what never goes (the repositories, their
// files, a Workflow folder the user chose, tickets in the default Workflow folder, other Profiles).
import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DocsHub } from '../../src/main/docs/watch'
import { readGateConfig } from '../../src/main/gate/state'
import { gateRegistryRepos } from '../../src/main/getting-started/demo'
import type { ConnectScript, ScriptRun } from '../../src/main/projects/connect'
import { projectOfFolder } from '../../src/main/projects/project-of-folder'
import { folderMissing, profilesOfPath } from '../../src/main/projects/missing-folder'
import { ProjectRemover, removalPreview, removeProject as removeConfirmed, type ProjectRemovalDeps, type RemoveProjectResult } from '../../src/main/projects/remove'
import { readProfileDir } from '../../src/main/projects/review-offer'
import { ProjectStore, runGit } from '../../src/main/projects/store'
import { WorkflowHub } from '../../src/main/workflow/watch'
import type { RemovalConfirmed } from '../../src/shared/ipc/projects'
import { removeTestTree } from '../remove'

/**
 * Every fs.watch handle worfy's watches open (the documents' watch and the Windows watch of the
 * Tickets both go through watch-gone.ts), by the folder it holds, until it is closed.
 */
const { openWatches } = vi.hoisted(() => ({ openWatches: new Map<object, string>() }))
vi.mock('../../src/main/watch-gone', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/main/watch-gone')>()
  const watchWithNode: typeof real.watchWithNode = (path, recursive, onEvent, onError) => {
    const handle = real.watchWithNode(path, recursive, onEvent, onError)
    const close = handle.close.bind(handle)
    openWatches.set(handle, path)
    handle.close = () => {
      openWatches.delete(handle)
      close()
    }
    return handle
  }
  return { ...real, watchWithNode }
})

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const BIN = join(REPO, 'harness', 'bin')

let scratch: string
let home: string
let harnessHome: string

/** Variables that would point the Harness scripts elsewhere: the gate exports CLAUDE_GATE_CONFIG to the tests it runs. */
const OUTSIDE = /^(GIT_|CLAUDE_GATE_|CLAUDE_PROFILES_DIR$|PROJECT_CONNECT_|ELECTRON_RUN_AS_NODE$)/

/** The environment of the Harness scripts: everything in the temporary folder, never the machine's ~/.claude. */
function sandboxEnv(): NodeJS.ProcessEnv {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !OUTSIDE.test(key)))
  return {
    ...env,
    HOME: home,
    USERPROFILE: home,
    HARNESS_HOME: harnessHome,
    CLAUDE_CONFIG_DIR: join(home, '.claude'),
    PROJECT_CONNECT_QMD: join(scratch, 'no-qmd'),
    GIT_AUTHOR_NAME: 't',
    GIT_AUTHOR_EMAIL: 't@t',
    GIT_COMMITTER_NAME: 't',
    GIT_COMMITTER_EMAIL: 't@t',
  }
}

function runScript(script: string, args: readonly string[], stdin: string, cwd = scratch): Promise<ScriptRun> {
  return new Promise((done, reject) => {
    const child = spawn('node', [join(BIN, script), ...args], { cwd, env: sandboxEnv() })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')))
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')))
    child.on('error', reject)
    child.on('close', (code) => done({ code, stdout, stderr }))
    child.stdin.end(stdin)
  })
}

const realConnect: ConnectScript = (args, stdin) => runScript('project-connect', args, stdin)

function git(cwd: string, ...args: string[]): string {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', '-c', 'maintenance.auto=false', ...args], { cwd, env, encoding: 'utf8' }).trim()
}

function makeRepo(path: string): string {
  mkdirSync(path, { recursive: true })
  git(path, 'init', '-q', '-b', 'main')
  writeFileSync(join(path, 'package.json'), '{"scripts":{"lint":"eslint .","test":"vitest run"}}\n')
  git(path, 'add', 'package.json')
  git(path, 'commit', '-q', '-m', 'init')
  return realpathSync.native(path)
}

/** Everything git would report in a repository, and its HEAD: equal before and after means it was not touched. */
const repoState = (repo: string): string => `${git(repo, 'status', '--porcelain', '--ignored', '--untracked-files=all')}\n${git(repo, 'rev-parse', 'HEAD')}`

/** A draft as skill connect-project proposes it (harness/bin/tests/project-connect.test.sh, draft()). */
function draft(name: string, mode: 'full' | 'silent', folder: string | null, matches: readonly string[]): string {
  const profile = {
    schema: 2,
    name,
    title: name,
    mode,
    language: { reports: 'en', team: 'en', docs: 'en' },
    attribution: mode === 'silent' ? 'off' : 'on',
    layout: { summary: 'one package', packages: ['.'], repos: null },
    stack: ['node'],
    commands: { install: 'npm ci', lint: 'npm run lint', typecheck: null, test: 'npm test', test_one: null, contract: null, e2e: null, build: null, verify: 'npm test', prepare_tree: 'npm ci', requires: [] },
    parallel: 'worktrees',
    worktree: { root: `${matches[0]}/.claude/worktrees/`, base: 'origin/main', implementer: null, reviewer: null },
    tickets: { root: '.scratch/', path: '.scratch/<epic>/issues/NN-*.md', trail_section: '## Where in the code', spec: '.scratch/<epic>/spec.md', branch: null },
    workflow: { folder, ticket_skill: 'ship-ticket', implementer_steps: 'steps 1-8', finish: 'local-green', merge: 'orchestrator' },
    numbering: null,
    deploy: null,
    github: { account: null },
    docs: null,
    lessons: 'repo:docs/lessons',
    mcp: { allowed: ['plugin_worfy_qmd'] },
    review: { lenses: ['correctness'], ticket_lenses: ['correctness'] },
  }
  const gate = matches.map((match) => ({ key: basename(match), match, profile: name, pm: 'npm', root: { fast: ['lint', 'test'], full: ['lint', 'test'] }, workspace: {} }))
  return JSON.stringify({ profile, rules: `# ${name}\n\n## Sources\n\n- package.json\n`, gate })
}

/** Connects a project through the real script; the test fails here when the Harness refuses. */
async function connect(name: string, mode: 'full' | 'silent', folder: string | null, matches: readonly string[]): Promise<void> {
  const run = await realConnect(['--no-qmd'], draft(name, mode, folder, matches))
  expect(run.code, run.stdout + run.stderr).toBe(0)
}

const registry = (): { key: string; profile: string; match: string }[] =>
  (JSON.parse(readFileSync(join(harnessHome, 'gate', 'config.json'), 'utf8')) as { repos: { key: string; profile: string; match: string }[] }).repos

/** What the removal was asked to do, in order. */
let log: string[]
let store: ProjectStore

function storeOver(): ProjectStore {
  return new ProjectStore(join(scratch, 'data'), runGit, async (folder) => {
    const run = await runScript('profile', ['-C', folder, '--field', '_resolved.workspace'], '', folder)
    const value = run.stdout.trim()
    return run.code === 0 && value !== '' && value !== 'null' ? value : null
  })
}

/** The removal's parts over the sandbox; `connect` replaces the real script, noted either way. */
function deps(sessions: { sessionId: string; cwd: string }[] = [], connectScript: ConnectScript = realConnect): ProjectRemovalDeps {
  return {
    projects: {
      get: (id) => store.get(id),
      list: () => store.list(),
      saveCanvas: () => null,
      remove: (id) => {
        log.push(`list remove ${store.get(id).name}`)
        store.remove(id)
      },
    },
    harnessHome: () => harnessHome,
    profileDir: (root) => readProfileDir((cwd, args) => runScript('profile', args, '', cwd), root),
    registeredRepos: gateRegistryRepos(() => join(harnessHome, 'gate')),
    gateEntries: async () => (await readGateConfig(join(harnessHome, 'gate')))?.repos ?? null,
    connect: async (args, stdin) => {
      log.push(`project-connect ${args.join(' ')}`)
      return connectScript(args, stdin)
    },
    stopOrchestrators: (projectIds) => {
      log.push(`stop ${projectIds.map((id) => store.get(id).name).join(' ')}`)
      return () => log.push('release')
    },
    holdWatches: (projects) => {
      log.push(`hold watches ${projects.map((project) => project.name).join(' ')}`)
      return Promise.resolve(() => {
        log.push('watch again')
        return Promise.resolve()
      })
    },
    sessions: {
      list: () => sessions,
      close: (sessionId) => {
        log.push(`close ${sessionId}`)
        return Promise.resolve()
      },
    },
  }
}

/** What the dialog shows for the Project now, and hands back when the person says yes; a refused preview has no yes. */
async function shown(id: string): Promise<RemovalConfirmed> {
  const preview = await removalPreview(deps(), id)
  return preview.status === 'ready' ? { profile: preview.profile, folderMissing: preview.folderMissing, paths: preview.paths } : { profile: 'none shown', folderMissing: false, paths: ['none shown'] }
}

/** The removal as the dialog asks for it: with what it shows at that moment. */
const removeProject = async (parts: ProjectRemovalDeps, id: string): Promise<RemoveProjectResult> => removeConfirmed(parts, id, await shown(id))

async function listed(path: string): Promise<{ id: string; name: string; path: string }> {
  const added = await store.add(path)
  if (added.status !== 'added') throw new Error(`not added: ${added.reason}`)
  return added.project
}

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-project-remove-')))
  home = join(scratch, 'home')
  harnessHome = join(home, '.claude', 'worfy-harness')
  mkdirSync(harnessHome, { recursive: true })
  log = []
  store = storeOver()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
  removeTestTree(scratch)
})

describe('Remove project of a Full mode repository', () => {
  it('previews what goes and what stays, removes through project-connect --remove, then the list, and the folder connects again', async () => {
    const shop = makeRepo(join(scratch, 'shop'))
    const other = makeRepo(join(scratch, 'other'))
    await connect('shop', 'full', null, [shop])
    await connect('other', 'full', null, [other])
    mkdirSync(join(harnessHome, 'runs', 'shop', 'marks'), { recursive: true })
    writeFileSync(join(harnessHome, 'runs', 'shop', 'marks', 'todo-01.json'), '{}')
    const project = await listed(shop)
    const kept = await listed(other)
    const shopBefore = repoState(shop)

    const preview = await removalPreview(deps(), project.id)
    expect(preview).toStrictEqual({
      status: 'ready',
      profile: 'shop',
      profileDir: expect.stringMatching(/[\\/]projects[\\/]shop$/) as unknown as string,
      folderMissing: false,
      paths: [shop],
      runs: expect.stringMatching(/[\\/]runs[\\/]shop$/) as unknown as string,
      qmd: [],
      mode: 'full',
      workflowFolder: null,
      alsoListed: [],
    })
    expect(preview.status === 'ready' && preview.runs).toBe(join(harnessHome, 'runs', 'shop'))

    const sessions = [
      { sessionId: 'inside', cwd: join(shop, '.claude', 'worktrees', '05') },
      { sessionId: 'outside', cwd: other },
    ]
    expect(await removeProject(deps(sessions), project.id)).toStrictEqual({ status: 'removed', notes: [] })
    // The order of the ticket: the Orchestrator and the Sessions of the Project, the script, then the list.
    expect(log).toStrictEqual(['stop shop', 'close inside', 'hold watches shop', 'project-connect --remove shop', 'list remove shop', 'release', 'watch again'])

    // What goes.
    expect(registry().map((entry) => entry.profile)).toStrictEqual(['other'])
    expect(existsSync(join(harnessHome, 'projects', 'shop'))).toBe(false)
    expect(existsSync(join(harnessHome, 'runs', 'shop'))).toBe(false)
    expect(store.list().map((each) => each.id)).toStrictEqual([kept.id])
    // What stays: the repository and every file in it, the other Profile, worfy's data folder of the Project.
    expect(repoState(shop)).toBe(shopBefore)
    expect(existsSync(join(harnessHome, 'projects', 'other', 'profile.json'))).toBe(true)
    expect(existsSync(store.dataDir(project.id))).toBe(true)
    expect((await runScript('profile', ['-C', shop, '--name'], '', shop)).code).toBe(3)

    // The same folder connects again, without "already in the gate registry", and joins the list again.
    const again = await realConnect(['--no-qmd'], draft('shop', 'full', null, [shop]))
    expect(again.stdout + again.stderr).not.toContain('already in the gate registry')
    expect(again.code).toBe(0)
    expect((await listed(shop)).path).toBe(shop)
  })

  // worfy-polish ticket 464: `saves` are the answers of the Canvas's write, in order; the last one goes on.
  describe('a Canvas that cannot be written', () => {
    async function removal(saves: (string | null)[], loseCanvas?: boolean) {
      const shop = makeRepo(join(scratch, 'shop'))
      await connect('shop', 'full', null, [shop])
      const project = await listed(shop)
      const parts = deps([{ sessionId: 'inside', cwd: shop }])
      let asked = 0
      parts.projects.saveCanvas = () => saves[Math.min(asked++, saves.length - 1)]!
      const result = await removeConfirmed(parts, project.id, await shown(project.id), loseCanvas)
      return { result, profiles: registry().map((entry) => entry.profile), ids: store.list().map((each) => each.id), project }
    }

    it('is refused with the reason before anything closes: the Profile and the Project stay', async () => {
      const { result, profiles, ids, project } = await removal(['the disk is full'])
      expect(result).toStrictEqual({
        status: 'refused',
        reason: 'The Canvas of the Project could not be saved: the disk is full. Nothing was removed.',
        workflowFolder: null,
        canvasNotSaved: true,
      })
      expect(log).toStrictEqual([])
      expect(profiles).toStrictEqual(['shop'])
      expect(ids).toStrictEqual([project.id])
    })

    it('that stops being written while the Sessions close is refused before the script', async () => {
      const { result, profiles, ids, project } = await removal([null, 'the disk is full'])
      expect(result).toMatchObject({ status: 'refused', canvasNotSaved: true })
      expect(log).toStrictEqual(['stop shop', 'close inside', 'hold watches shop', 'release', 'watch again'])
      expect(profiles).toStrictEqual(['shop'])
      expect(ids).toStrictEqual([project.id])
    })

    it('that stops being written while the script runs keeps the Project in the list, and the reason says what is left to do', async () => {
      const { result, profiles, ids, project } = await removal([null, null, 'the disk is full'])
      expect(result).toStrictEqual({
        status: 'refused',
        reason: 'The Harness removed the Profile shop, but the Project stays in the list: its Canvas changed meanwhile and could not be saved. "Remove from list" takes it out.',
        workflowFolder: null,
      })
      expect(profiles).toStrictEqual([])
      expect(ids).toStrictEqual([project.id])
    })

    it('goes with the Project once the person agreed to lose the changes', async () => {
      const { result, profiles, ids } = await removal(['the disk is full'], true)
      expect(result).toStrictEqual({ status: 'removed', notes: [] })
      expect(profiles).toStrictEqual([])
      expect(ids).toStrictEqual([])
    })
  })

  it('a refusal of the script leaves the Project in the list and the Profile in place, with the script\'s words', async () => {
    const shop = makeRepo(join(scratch, 'shop'))
    await connect('shop', 'full', null, [shop])
    const project = await listed(shop)
    const refusing: ConnectScript = () =>
      Promise.resolve({ code: 1, stdout: JSON.stringify({ ok: false, errors: [{ path: '', kind: 'write', message: 'the commit failed; the removal was rolled back' }] }), stderr: '' })
    const result = await removeProject(deps([], refusing), project.id)
    expect(result).toStrictEqual({
      status: 'refused',
      reason: 'The Harness did not remove the Profile shop, so the Project stays in the list: the commit failed; the removal was rolled back',
      workflowFolder: null,
    })
    expect(log).toStrictEqual(['stop shop', 'hold watches shop', 'project-connect --remove shop', 'release', 'watch again'])
    expect(store.list().map((each) => each.id)).toStrictEqual([project.id])
    expect(registry().map((entry) => entry.profile)).toStrictEqual(['shop'])
  })

  it('a Harness older than --remove (exit 2), or one that cannot start, is a refusal that removes nothing', async () => {
    const shop = makeRepo(join(scratch, 'shop'))
    await connect('shop', 'full', null, [shop])
    const project = await listed(shop)
    const old: ConnectScript = () => Promise.resolve({ code: 2, stdout: '', stderr: 'unknown option --remove' })
    const older = await removeProject(deps([], old), project.id)
    expect(older.status === 'refused' && older.reason).toMatch(/does not know --remove\. Update the Harness plugin/)
    const missing: ConnectScript = () => Promise.reject(new Error('spawn node ENOENT'))
    const gone = await removeProject(deps([], missing), project.id)
    expect(gone.status === 'refused' && gone.reason).toBe('The Harness could not be run: spawn node ENOENT. The Project stays in the list.')
    expect(store.list().map((each) => each.id)).toStrictEqual([project.id])
    expect(existsSync(join(harnessHome, 'projects', 'shop', 'profile.json'))).toBe(true)
  })

  it('"no profile" from the script counts as done only when no registry entry of the Profile is left', async () => {
    const shop = makeRepo(join(scratch, 'shop'))
    await connect('shop', 'full', null, [shop])
    const project = await listed(shop)
    const noProfile = { code: 1, stdout: JSON.stringify({ ok: false, errors: [{ path: '', kind: 'value', message: 'no profile shop: it does not exist' }] }), stderr: '' }
    // The registry still names the Profile: nothing was freed.
    const stillListed = await removeProject(deps([], () => Promise.resolve(noProfile)), project.id)
    expect(stillListed).toStrictEqual({
      status: 'refused',
      reason: `The Harness has no Profile shop to remove, but its gate registry still names it for ${shop}: nothing was freed, and the Project stays in the list.`,
      workflowFolder: null,
    })
    expect(store.list().map((each) => each.id)).toStrictEqual([project.id])
    // Removed meanwhile by another run of the Harness: the registry is clear, so the list is all that is left.
    const removedMeanwhile: ConnectScript = async () => {
      expect((await realConnect(['--remove', 'shop', '--no-qmd'], '')).code).toBe(0)
      return noProfile
    }
    expect(await removeProject(deps([], removedMeanwhile), project.id)).toStrictEqual({ status: 'removed', notes: [] })
    expect(store.list()).toStrictEqual([])
  })

  it('a Profile in the old Harness folder (~/.claude/profiles) is refused before anything closes: --remove would not find it', async () => {
    const shop = makeRepo(join(scratch, 'shop'))
    const old = join(home, '.claude', 'profiles', 'shop')
    mkdirSync(old, { recursive: true })
    writeFileSync(join(old, 'profile.json'), JSON.stringify({ schema: 1, name: 'shop' }))
    mkdirSync(join(harnessHome, 'gate'), { recursive: true })
    writeFileSync(join(harnessHome, 'gate', 'config.json'), JSON.stringify({ repos: [{ key: 'shop', match: shop, profile: 'shop' }] }))
    expect((await runScript('profile', ['-C', shop, '--dir'], '', shop)).stdout.trim()).toBe(old)
    const project = await listed(shop)
    const result = await removeProject(deps([{ sessionId: 'inside', cwd: shop }]), project.id)
    expect(result).toStrictEqual({
      status: 'refused',
      reason: `The Profile shop is in the old Harness folder ${join(home, '.claude', 'profiles')}, and the Harness removes only Profiles in ${join(harnessHome, 'projects')}. Move the old Harness to the plugin first (Command palette: First-run checks), then remove the project. "Remove from list" takes it out of worfy's list only.`,
      workflowFolder: null,
    })
    expect(log).toStrictEqual([])
    expect(registry().map((entry) => entry.profile)).toStrictEqual(['shop'])
    expect(existsSync(join(old, 'profile.json'))).toBe(true)
    expect(store.list().map((each) => each.id)).toStrictEqual([project.id])
  })

  it('qmd collections that stay are named: qmd not installed, real --remove output', async () => {
    const shop = makeRepo(join(scratch, 'shop'))
    await connect('shop', 'full', null, [shop])
    // The qmd field the qmd step writes; the sandbox has no qmd, so --remove keeps the collections and says why.
    const file = join(harnessHome, 'projects', 'shop', 'profile.json')
    writeFileSync(file, JSON.stringify({ ...(JSON.parse(readFileSync(file, 'utf8')) as object), qmd: { collections: ['shop-docs', 'shared'] } }))
    const project = await listed(shop)
    expect(await removeProject(deps(), project.id)).toStrictEqual({ status: 'removed', notes: ['The qmd collections shop-docs, shared stay: qmd is not installed.'] })
  })

  it('the git copy qmd read the documents from stays and is named in the notes', async () => {
    const shop = makeRepo(join(scratch, 'shop'))
    await connect('shop', 'full', null, [shop])
    const copy = join(home, '.cache', 'qmd', 'shop-main')
    makeRepo(copy)
    const project = await listed(shop)
    expect(await removeProject(deps(), project.id)).toStrictEqual({ status: 'removed', notes: [`The Harness kept ${copy}; delete it by hand once you no longer need it.`] })
    expect(existsSync(join(copy, 'package.json'))).toBe(true)
  })

  it('another listed Project inside the folder shares the Profile: its Orchestrator is held too, and it stays in the list, named in the notes', async () => {
    const code = join(scratch, 'code')
    const m1 = makeRepo(join(code, 'm1'))
    const m2 = makeRepo(join(code, 'm2'))
    const folder = realpathSync.native(code)
    await connect('code', 'silent', folder, [m1, m2])
    const project = await listed(folder)
    const inner = await listed(m1)
    const preview = await removalPreview(deps(), project.id)
    expect(preview.status === 'ready' && preview.alsoListed).toStrictEqual([`m1 (${m1})`])
    expect(await removeProject(deps(), project.id)).toStrictEqual({
      status: 'removed',
      notes: ['m1 stays in the list without a Profile: Remove from list takes it out, or Add project connects its folder again.'],
    })
    expect(log).toStrictEqual(['stop code m1', 'hold watches code m1', 'project-connect --remove code', 'list remove code', 'release', 'watch again'])
    expect(store.list().map((each) => each.id)).toStrictEqual([inner.id])
  })

  // worfy-polish ticket 147 (audit finding 130): a repository inside the removed one, registered with a Profile of
  // its own, is not part of the removal: its Sessions stay open, its Orchestrator runs on, the notice does not name it.
  it('a listed Project inside the folder with a Profile of its own is left alone: Sessions, Orchestrator, notes', async () => {
    const mono = makeRepo(join(scratch, 'mono'))
    const inner = makeRepo(join(mono, 'packages', 'inner'))
    await connect('mono', 'full', null, [mono])
    await connect('inner', 'full', null, [inner])
    const project = await listed(mono)
    const own = await listed(inner)
    const preview = await removalPreview(deps(), project.id)
    expect(preview.status === 'ready' && [preview.profile, preview.alsoListed]).toStrictEqual(['mono', []])

    const sessions = [
      { sessionId: 'mono-session', cwd: join(mono, 'src') },
      { sessionId: 'inner-session', cwd: join(inner, '.claude', 'worktrees', '03') },
    ]
    expect(await removeProject(deps(sessions), project.id)).toStrictEqual({ status: 'removed', notes: [] })
    expect(log).toStrictEqual(['stop mono', 'close mono-session', 'hold watches mono', 'project-connect --remove mono', 'list remove mono', 'release', 'watch again'])
    expect(store.list().map((each) => each.id)).toStrictEqual([own.id])
    expect(existsSync(join(harnessHome, 'projects', 'inner', 'profile.json'))).toBe(true)
  })

  // worfy-polish ticket 301: the Sessions of a Project are found by projectOfFolder, not by the path.
  it('closes a Session in a git worktree outside the root, also one removed since; those of another repository and of an inner Project live on', async () => {
    const mono = makeRepo(join(scratch, 'mono'))
    const inner = makeRepo(join(mono, 'packages', 'inner'))
    const foreign = makeRepo(join(scratch, 'foreign'))
    await connect('mono', 'full', null, [mono])
    await connect('inner', 'full', null, [inner])
    const project = await listed(mono)
    await listed(inner)
    const beside = (repo: string, name: string): string => {
      git(repo, 'worktree', 'add', '-q', '-b', name, join(scratch, name))
      return join(scratch, name)
    }
    const removed = beside(mono, 'mono-removed')
    const sessions = [
      { sessionId: 'inside', cwd: join(mono, 'src') },
      { sessionId: 'beside', cwd: beside(mono, 'mono-beside') },
      { sessionId: 'removed', cwd: removed },
      { sessionId: 'inner', cwd: inner },
      { sessionId: 'inner-beside', cwd: beside(inner, 'inner-beside') },
      { sessionId: 'foreign', cwd: foreign },
      { sessionId: 'foreign-beside', cwd: beside(foreign, 'foreign-beside') },
    ]
    // As the app looks a Session's folder up when it starts (sharedRegistry).
    expect(projectOfFolder(store.list(), removed)?.id).toBe(project.id)
    git(mono, 'worktree', 'remove', '--force', removed)
    expect(await removeProject(deps(sessions), project.id)).toStrictEqual({ status: 'removed', notes: [] })
    expect(log.filter((line) => line.startsWith('close '))).toStrictEqual(['close inside', 'close beside', 'close removed'])
  })

  it('closes a Session whose folder is a link inside the root that leads out of it, but not one in a Project inside that stays', async () => {
    const mono = makeRepo(join(scratch, 'mono'))
    const inner = makeRepo(join(mono, 'packages', 'inner'))
    await connect('mono', 'full', null, [mono])
    await connect('inner', 'full', null, [inner])
    const project = await listed(mono)
    await listed(inner)
    const elsewhere = join(scratch, 'elsewhere')
    mkdirSync(elsewhere)
    const link = (at: string): string => {
      symlinkSync(elsewhere, join(at, 'link'), 'junction')
      return join(at, 'link')
    }
    const sessions = [
      { sessionId: 'link', cwd: link(mono) },
      { sessionId: 'inner-link', cwd: link(inner) },
      { sessionId: 'elsewhere', cwd: elsewhere },
    ]
    expect(await removeProject(deps(sessions), project.id)).toStrictEqual({ status: 'removed', notes: [] })
    expect(log.filter((line) => line.startsWith('close '))).toStrictEqual(['close link'])
  })

  it('a listed Project inside the folder whose Profile cannot be told counts as sharing it: held, its Sessions closed, named', async () => {
    const mono = makeRepo(join(scratch, 'mono'))
    const inner = makeRepo(join(mono, 'packages', 'inner'))
    await connect('mono', 'full', null, [mono])
    await connect('inner', 'full', null, [inner])
    const project = await listed(mono)
    await listed(inner)
    const sessions = [
      { sessionId: 'mono-session', cwd: join(mono, 'src') },
      { sessionId: 'inner-session', cwd: inner },
    ]
    const base = deps(sessions)
    // bin/profile fails for the inner folder only: the removal cannot tell whose Profile it has.
    const unsure: ProjectRemovalDeps = { ...base, profileDir: (root) => (root === inner ? Promise.reject(new Error('bin/profile: exit code 1')) : base.profileDir(root)) }
    const preview = await removalPreview(unsure, project.id)
    expect(preview.status === 'ready' && preview.alsoListed).toStrictEqual([`inner (${inner})`])
    expect(await removeProject(unsure, project.id)).toStrictEqual({
      status: 'removed',
      notes: ['inner stays in the list without a Profile: Remove from list takes it out, or Add project connects its folder again.'],
    })
    expect(log).toStrictEqual(['stop mono inner', 'close mono-session', 'close inner-session', 'hold watches mono inner', 'project-connect --remove mono', 'list remove mono', 'release', 'watch again'])
  })

  it('a folder the Harness does not know is refused before anything is asked', async () => {
    // A Harness with a registry that does not name the folder: bin/profile answers exit 3.
    await connect('other', 'full', null, [makeRepo(join(scratch, 'other'))])
    const loose = makeRepo(join(scratch, 'loose'))
    const project = await listed(loose)
    const result = await removeProject(deps(), project.id)
    expect(result.status === 'refused' && result.reason).toBe(`The Harness of this Machine has no Profile for ${loose}, so none of its paths is taken. "Remove from list" takes it out of worfy's list only.`)
    expect(log).toStrictEqual([])
    expect(store.list().map((each) => each.id)).toStrictEqual([project.id])
  })
})

describe('Remove project in Silent mode', () => {
  it('tickets in the default Workflow folder: refused before anything closes, nothing removed, the folder named for Finder', async () => {
    const shop = makeRepo(join(scratch, 'shop'))
    await connect('shop', 'silent', null, [shop])
    const workflow = join(harnessHome, 'projects', 'shop', 'workflow')
    mkdirSync(join(workflow, 'epic', 'issues'), { recursive: true })
    writeFileSync(join(workflow, 'epic', 'issues', '01-ticket.md'), '# 01\n')
    const project = await listed(shop)

    const preview = await removalPreview(deps(), project.id)
    expect(preview.status === 'ready' && preview.workflowFolder).toStrictEqual({ path: expect.stringMatching(/[\\/]projects[\\/]shop[\\/]workflow$/) as unknown as string, inside: true, holdsFiles: true })

    const result = await removeProject(deps([{ sessionId: 'inside', cwd: shop }]), project.id)
    expect(result.status).toBe('refused')
    expect(result.status === 'refused' && result.reason).toMatch(/holds the project's own files \(its tickets\)\. worfy does not delete them.*Nothing was removed\.$/)
    expect(result.status === 'refused' && result.workflowFolder).toMatch(/[\\/]projects[\\/]shop[\\/]workflow$/)
    expect(log).toStrictEqual([])
    expect(readFileSync(join(workflow, 'epic', 'issues', '01-ticket.md'), 'utf8')).toBe('# 01\n')
    expect(registry().map((entry) => entry.profile)).toStrictEqual(['shop'])
    expect(store.list().map((each) => each.id)).toStrictEqual([project.id])
  })

  it('a default Workflow folder with commits only is refused before anything closes, as the Harness would refuse it', async () => {
    const shop = makeRepo(join(scratch, 'shop'))
    await connect('shop', 'silent', null, [shop])
    const workflow = join(harnessHome, 'projects', 'shop', 'workflow')
    // Files that came and went: no file now, but commits the Harness home's history cannot bring back.
    writeFileSync(join(workflow, '01.md'), '# 01\n')
    git(workflow, 'add', '01.md')
    git(workflow, 'commit', '-q', '-m', 'tickets')
    git(workflow, 'rm', '-q', '01.md')
    git(workflow, 'commit', '-q', '-m', 'moved')
    expect(readdirSync(workflow)).toStrictEqual(['.git'])
    // The Harness itself refuses this folder: the check in main says the same before anything closes.
    const before = registry()
    const harnessSays = await realConnect(['--remove', 'shop', '--no-qmd'], '')
    expect([harnessSays.code, harnessSays.stdout]).toStrictEqual([1, expect.stringContaining("holds the project's own files and commits") as unknown as string])
    expect(registry()).toStrictEqual(before)
    const project = await listed(shop)
    const result = await removeProject(deps([{ sessionId: 'inside', cwd: shop }]), project.id)
    expect(result.status === 'refused' && result.reason).toMatch(/^The Workflow folder .* holds the project's own files \(its tickets\)\. worfy does not delete them: move the folder .* out of .* first\. Nothing was removed\.$/)
    expect(result.status === 'refused' && result.workflowFolder).toMatch(/[\\/]projects[\\/]shop[\\/]workflow$/)
    // Nothing was stopped or closed, and the script never ran.
    expect(log).toStrictEqual([])
    expect(git(workflow, 'rev-list', '--count', 'HEAD')).toBe('2')
    expect(registry().map((entry) => entry.profile)).toStrictEqual(['shop'])
    expect(store.list().map((each) => each.id)).toStrictEqual([project.id])
  })

  it('a Project moved back to Full mode: the git history its Workflow folder leaves in the Profile folder is refused before anything closes', async () => {
    const shop = makeRepo(join(scratch, 'shop'))
    await connect('shop', 'silent', null, [shop])
    const workflow = join(harnessHome, 'projects', 'shop', 'workflow')
    mkdirSync(join(workflow, '.scratch', 'epic', 'issues'), { recursive: true })
    writeFileSync(join(workflow, '.scratch', 'epic', 'issues', '01-ticket.md'), '# 01\n')
    git(workflow, 'add', '-A')
    git(workflow, 'commit', '-q', '-m', 'tickets')
    const read = await runScript('profile-set', ['-C', shop, '--field', 'mode', '--field', 'workflow.folder', '--read'], '', shop)
    const { fingerprint } = JSON.parse(read.stdout) as { fingerprint: string }
    const moved = await runScript('profile-set', ['-C', shop, '--expect', fingerprint, '--move', 'full'], '', shop)
    expect(moved.code, moved.stderr).toBe(0)
    expect(existsSync(join(workflow, '.git'))).toBe(true)
    const project = await listed(shop)

    const preview = await removalPreview(deps(), project.id)
    expect(preview.status === 'ready' && [preview.mode, preview.workflowFolder]).toStrictEqual(['full', { path: expect.stringMatching(/[\\/]projects[\\/]shop[\\/]workflow$/) as unknown as string, inside: true, holdsFiles: true, earlier: true }])

    const result = await removeProject(deps([{ sessionId: 'inside', cwd: shop }]), project.id)
    expect(result.status === 'refused' && result.reason).toMatch(/^The earlier Workflow folder .* of this Project still holds files or the git history of its tickets\. worfy does not delete them: move the folder .* out of .* first\. Nothing was removed\.$/)
    expect(result.status === 'refused' && result.workflowFolder).toMatch(/[\\/]projects[\\/]shop[\\/]workflow$/)
    expect(log).toStrictEqual([])
    expect(registry().map((entry) => entry.profile)).toStrictEqual(['shop'])

    // Moved out, as the refusal says: nothing is in the way any more.
    renameSync(workflow, join(scratch, 'old-workflow'))
    expect((await removeProject(deps(), project.id)).status).toBe('removed')
  })

  it('a Workflow folder the person chose, with an earlier default one still in the Profile folder: refused before anything closes', async () => {
    const shop = makeRepo(join(scratch, 'shop'))
    const chosen = join(scratch, 'chosen')
    mkdirSync(chosen)
    await connect('shop', 'silent', chosen, [shop])
    const workflow = join(harnessHome, 'projects', 'shop', 'workflow')
    mkdirSync(workflow)
    writeFileSync(join(workflow, '01.md'), '# 01\n')
    const project = await listed(shop)
    const result = await removeProject(deps([{ sessionId: 'inside', cwd: shop }]), project.id)
    expect(result.status === 'refused' && result.reason).toMatch(/^The earlier Workflow folder /)
    expect(log).toStrictEqual([])
  })

  it('a refusal of the script about the Workflow folder after the preview (a race) still names the folder', async () => {
    const shop = makeRepo(join(scratch, 'shop'))
    await connect('shop', 'silent', null, [shop])
    const project = await listed(shop)
    const refusing: ConnectScript = () =>
      Promise.resolve({ code: 1, stdout: JSON.stringify({ ok: false, errors: [{ path: '', kind: 'value', message: "the Workflow folder holds the project's own files: move it out first; nothing was removed" }] }), stderr: '' })
    const result = await removeProject(deps([], refusing), project.id)
    expect(result.status === 'refused' && result.workflowFolder).toMatch(/[\\/]projects[\\/]shop[\\/]workflow$/)
    expect(log).toStrictEqual(['stop shop', 'hold watches shop', 'project-connect --remove shop', 'release', 'watch again'])
    expect(store.list().map((each) => each.id)).toStrictEqual([project.id])
  })

  it('a project over several repositories: its Workflow folder (the folder above) and both repositories stay; both connect again', async () => {
    const pair = join(scratch, 'pair')
    const one = makeRepo(join(pair, 'one'))
    const two = makeRepo(join(pair, 'two'))
    const folder = realpathSync.native(pair)
    writeFileSync(join(folder, '01-ticket.md'), '# 01\n')
    await connect('pair', 'silent', folder, [one, two])
    const project = await listed(folder)
    expect(project.path).toBe(folder)
    const before = [repoState(one), repoState(two), readdirSync(folder).sort().join(' ')]

    const preview = await removalPreview(deps(), project.id)
    expect(preview.status === 'ready' && [preview.mode, preview.paths, preview.workflowFolder]).toStrictEqual(['silent', [one, two], { path: folder, inside: false, holdsFiles: true }])
    expect(await removeProject(deps(), project.id)).toStrictEqual({ status: 'removed', notes: [] })
    expect([repoState(one), repoState(two), readdirSync(folder).sort().join(' ')]).toStrictEqual(before)
    expect(readFileSync(join(folder, '01-ticket.md'), 'utf8')).toBe('# 01\n')
    expect(registry()).toStrictEqual([])

    // One of the freed repositories connects as a project of its own.
    const alone = await realConnect(['--no-qmd'], draft('one', 'full', null, [one]))
    expect(alone.code, alone.stdout + alone.stderr).toBe(0)
  })

  it('a repository listed on its own whose Profile also covers another repository is refused: the other would go too', async () => {
    const pair = join(scratch, 'pair')
    const one = makeRepo(join(pair, 'one'))
    const two = makeRepo(join(pair, 'two'))
    await connect('pair', 'silent', realpathSync.native(pair), [one, two])
    const project = await listed(one)
    const result = await removeProject(deps(), project.id)
    expect(result.status === 'refused' && result.reason).toBe(
      `The Profile pair also covers ${two}, outside ${one}: removing it would remove those too. Remove the Project of the folder that holds them all instead.`,
    )
    expect(log).toStrictEqual([])
    expect(registry().map((entry) => entry.match)).toStrictEqual([one, two])
  })
})

// The folder was moved or deleted, or its disk is not connected: bin/profile cannot open it, so the Profile is the only one
// the gate registry has for the path (worfy-polish ticket 313). What is deleted hangs on that answer.
describe('Remove project whose folder is not there', () => {
  const profileFile = (name: string): string => join(harnessHome, 'projects', name, 'profile.json')
  const gateFile = (): string => join(harnessHome, 'gate', 'config.json')

  /** Every file of the Harness home but git's own, with its text: equal before and after means nothing was removed. */
  const harnessState = (): string[] =>
    readdirSync(harnessHome, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .filter((file) => !file.includes(`${sep}.git${sep}`))
      .sort()
      .map((file) => `${file}\n${readFileSync(file, 'utf8')}`)

  /** The registry with its entries changed by hand, as a person or another tool may leave it. */
  function editRegistry(change: (repos: { key: string; profile?: string; match: string }[]) => unknown[]): void {
    writeFileSync(gateFile(), JSON.stringify({ repos: change(registry()) }))
  }

  /** The removal of `project` refuses with `reason`, both in the dialog and past it, and nothing at all changes. */
  async function refusesAll(project: { id: string }, reason: RegExp): Promise<void> {
    const before = harnessState()
    const listBefore = store.list().map((each) => each.id)
    const registeredPaths = (await deps().registeredRepos('shop')).concat('any')
    expect(await removalPreview(deps(), project.id)).toStrictEqual({ status: 'refused', reason: expect.stringMatching(reason) as unknown as string })
    // Whatever the window sent along.
    for (const folderMissing of [true, false]) {
      const result = await removeConfirmed(deps([{ sessionId: 'inside', cwd: scratch }]), project.id, { profile: 'shop', folderMissing, paths: registeredPaths })
      expect(result).toStrictEqual({ status: 'refused', reason: expect.stringMatching(reason) as unknown as string, workflowFolder: null })
    }
    expect(log).toStrictEqual([])
    expect(harnessState()).toStrictEqual(before)
    expect(store.list().map((each) => each.id)).toStrictEqual(listBefore)
  }

  it('a moved folder: the Profile and its registry entry go, another Profile stays, and the folder connects at its new place under the same name', async () => {
    const shop = makeRepo(join(scratch, 'shop'))
    const other = makeRepo(join(scratch, 'other'))
    await connect('shop', 'full', null, [shop])
    await connect('other', 'full', null, [other])
    const project = await listed(shop)
    const kept = await listed(other)
    const before = repoState(shop)
    const moved = join(scratch, 'moved', 'shop')
    mkdirSync(dirname(moved))
    renameSync(shop, moved)

    const preview = await removalPreview(deps(), project.id)
    expect(preview).toMatchObject({ status: 'ready', profile: 'shop', profileDir: join(harnessHome, 'projects', 'shop'), folderMissing: true, paths: [shop], mode: 'full' })
    // Asking removes nothing.
    expect(registry().map((entry) => entry.profile)).toStrictEqual(['shop', 'other'])
    expect(log).toStrictEqual([])

    const sessions = [
      { sessionId: 'inside', cwd: join(shop, 'src') },
      { sessionId: 'outside', cwd: other },
    ]
    expect(await removeConfirmed(deps(sessions), project.id, { profile: 'shop', folderMissing: true, paths: [shop] })).toStrictEqual({ status: 'removed', notes: [] })
    expect(log).toStrictEqual(['stop shop', 'close inside', 'hold watches shop', 'project-connect --remove shop', 'list remove shop', 'release', 'watch again'])
    expect(registry().map((entry) => entry.profile)).toStrictEqual(['other'])
    expect(existsSync(join(harnessHome, 'projects', 'shop'))).toBe(false)
    expect(existsSync(profileFile('other'))).toBe(true)
    expect(store.list().map((each) => each.id)).toStrictEqual([kept.id])
    expect(repoState(moved)).toBe(before)

    await connect('shop', 'full', null, [realpathSync.native(moved)])
    expect(registry().map((entry) => entry.profile)).toStrictEqual(['other', 'shop'])
  })

  it('no Profile with this path: refused, nothing removed', async () => {
    const shop = makeRepo(join(scratch, 'shop'))
    await connect('other', 'full', null, [makeRepo(join(scratch, 'shop-2'))])
    const project = await listed(shop)
    removeTestTree(shop)
    await refusesAll(project, /^The folder .*shop is not there, and no Profile in the gate registry of this Machine has this path\. Nothing was removed\. If the folder is on a disk that is not connected, connect it/)
  })

  it('two Profiles with this path: refused with both names, nothing removed', async () => {
    const shop = makeRepo(join(scratch, 'shop'))
    await connect('shop', 'full', null, [shop])
    await connect('twin', 'full', null, [makeRepo(join(scratch, 'twin'))])
    const project = await listed(shop)
    editRegistry((repos) => repos.map((entry) => ({ ...entry, match: shop })))
    removeTestTree(shop)
    await refusesAll(project, /several Profiles in the gate registry of this Machine have this path: shop, twin\. .*so nothing was removed\. Leave the path to one of them/)
  })

  it('a gate registry that cannot be read, and a Profile the registry names but the Harness has not: refused, nothing removed', async () => {
    const shop = makeRepo(join(scratch, 'shop'))
    await connect('shop', 'full', null, [shop])
    const project = await listed(shop)
    removeTestTree(shop)
    const text = readFileSync(gateFile(), 'utf8')
    writeFileSync(gateFile(), '{ broken')
    await refusesAll(project, /the gate registry of this Machine, which would tell its Profile, is missing or cannot be read\. Nothing was removed\./)
    writeFileSync(gateFile(), text)
    editRegistry((repos) => repos.map((entry) => ({ ...entry, profile: 'gone' })))
    await refusesAll(project, /gives it the Profile gone, but there is no such Profile in .*projects\. Nothing was removed\./)
  })

  it('the Profile of a repository inside the missing folder is not taken for the folder\'s own', async () => {
    const mono = makeRepo(join(scratch, 'mono'))
    const inner = makeRepo(join(mono, 'packages', 'inner'))
    await connect('inner', 'full', null, [inner])
    const project = await listed(mono)
    await listed(inner)
    removeTestTree(mono)
    await refusesAll(project, /no Profile in the gate registry of this Machine has this path/)
  })

  it('a missing repository inside the folder of a Profile is not that Profile: refused, the Profile covers more', async () => {
    const mono = makeRepo(join(scratch, 'mono'))
    const inner = makeRepo(join(mono, 'packages', 'inner'))
    await connect('mono', 'full', null, [mono])
    const project = await listed(inner)
    removeTestTree(inner)
    await refusesAll(project, /^The Profile mono also covers .*mono, outside .*inner: removing it would remove those too/)
  })

  it('a listed Project inside the missing folder with a Profile of its own is left alone', async () => {
    const mono = makeRepo(join(scratch, 'mono'))
    const inner = makeRepo(join(mono, 'packages', 'inner'))
    await connect('mono', 'full', null, [mono])
    await connect('inner', 'full', null, [inner])
    const project = await listed(mono)
    const own = await listed(inner)
    removeTestTree(mono)
    const preview = await removalPreview(deps(), project.id)
    expect(preview).toMatchObject({ status: 'ready', profile: 'mono', alsoListed: [] })
    const sessions = [{ sessionId: 'inner-session', cwd: inner }]
    expect(await removeProject(deps(sessions), project.id)).toStrictEqual({ status: 'removed', notes: [] })
    expect(log).toStrictEqual(['stop mono', 'hold watches mono', 'project-connect --remove mono', 'list remove mono', 'release', 'watch again'])
    expect(registry().map((entry) => entry.profile)).toStrictEqual(['inner'])
    expect(store.list().map((each) => each.id)).toStrictEqual([own.id])
  })

  it('a folder that came back after the dialog asked, and one that went: refused before anything closes, until the person is asked again', async () => {
    const shop = makeRepo(join(scratch, 'shop'))
    await connect('shop', 'full', null, [shop])
    const project = await listed(shop)
    const away = join(scratch, 'away')
    const before = harnessState()

    renameSync(shop, away)
    const missing = await shown(project.id)
    renameSync(away, shop)
    const back = await removeConfirmed(deps([{ sessionId: 'inside', cwd: shop }]), project.id, missing)
    expect(back.status === 'refused' && back.reason).toMatch(/shop is there again: this changed after the dialog was opened\. Nothing was removed\./)

    const there = await shown(project.id)
    renameSync(shop, away)
    const went = await removeConfirmed(deps([{ sessionId: 'inside', cwd: shop }]), project.id, there)
    expect(went.status === 'refused' && went.reason).toMatch(/shop is not there any more: this changed after the dialog was opened\. Nothing was removed\./)

    expect([missing.folderMissing, there.folderMissing]).toStrictEqual([true, false])
    expect(log).toStrictEqual([])
    expect(harnessState()).toStrictEqual(before)
    expect(store.list().map((each) => each.id)).toStrictEqual([project.id])
  })

  it('a folder that comes back while the Sessions close: the script is not run', async () => {
    const shop = makeRepo(join(scratch, 'shop'))
    await connect('shop', 'full', null, [shop])
    const project = await listed(shop)
    const away = join(scratch, 'away')
    renameSync(shop, away)
    const parts = deps([{ sessionId: 'inside', cwd: shop }])
    const result = await removeConfirmed({ ...parts, sessions: { ...parts.sessions, close: () => Promise.resolve(renameSync(away, shop)) } }, project.id, await shown(project.id))
    expect(result.status === 'refused' && result.reason).toMatch(/shop is there again/)
    expect(log).toStrictEqual(['stop shop', 'hold watches shop', 'release', 'watch again'])
    expect(registry().map((entry) => entry.profile)).toStrictEqual(['shop'])
    expect(store.list().map((each) => each.id)).toStrictEqual([project.id])
  })

  it('a folder that goes while the Sessions close: the script is not run', async () => {
    const shop = makeRepo(join(scratch, 'shop'))
    await connect('shop', 'full', null, [shop])
    const project = await listed(shop)
    const parts = deps([{ sessionId: 'inside', cwd: shop }])
    const result = await removeConfirmed({ ...parts, sessions: { ...parts.sessions, close: () => Promise.resolve(renameSync(shop, join(scratch, 'away'))) } }, project.id, await shown(project.id))
    expect(result.status === 'refused' && result.reason).toMatch(/shop is not there any more: this changed after the dialog was opened\. Nothing was removed\./)
    expect(log).toStrictEqual(['stop shop', 'hold watches shop', 'release', 'watch again'])
    expect(registry().map((entry) => entry.profile)).toStrictEqual(['shop'])
    expect(store.list().map((each) => each.id)).toStrictEqual([project.id])
  })

  it('a registry entry rewritten to another folder, while the dialog is open or while the Sessions close: the script is not run', async () => {
    const shop = makeRepo(join(scratch, 'shop'))
    await connect('shop', 'full', null, [shop])
    const project = await listed(shop)
    removeTestTree(shop)
    const asked = await shown(project.id)
    const elsewhere = join(scratch, 'elsewhere')
    const parts = deps([{ sessionId: 'inside', cwd: shop }])
    const rewriting = (change: () => void): ProjectRemovalDeps => ({ ...parts, sessions: { ...parts.sessions, close: () => Promise.resolve(change()) } })
    const stopped = ['stop shop', 'hold watches shop', 'release', 'watch again']

    // The only entry goes to another folder: the path has no Profile any more.
    const moved = await removeConfirmed(rewriting(() => editRegistry((repos) => repos.map((entry) => ({ ...entry, match: elsewhere })))), project.id, asked)
    expect(moved.status === 'refused' && moved.reason).toMatch(/no Profile in the gate registry of this Machine has this path\. Nothing was removed\./)
    expect(log).toStrictEqual(stopped)
    expect(registry().map((entry) => entry.match)).toStrictEqual([elsewhere])

    // The Profile gets one more folder, inside this one: still its Profile, but not what the dialog listed.
    const inner = join(shop, 'inner')
    editRegistry((repos) => repos.map((entry) => ({ ...entry, match: shop })))
    log = []
    const more = await removeConfirmed(rewriting(() => editRegistry((repos) => [...repos, { key: 'inner', profile: 'shop', match: inner }])), project.id, asked)
    const reason = `The gate registry has the Profile shop for ${shop}, ${inner} now, and the dialog showed ${shop}. Nothing was removed. Close this dialog and choose "Remove project…" again to see what it removes now.`
    expect(more).toStrictEqual({ status: 'refused', reason, workflowFolder: null })
    expect(log).toStrictEqual(stopped)

    // The same difference, there before the yes: nothing is stopped or closed.
    log = []
    expect(await removeConfirmed(parts, project.id, asked)).toStrictEqual({ status: 'refused', reason, workflowFolder: null })
    expect(log).toStrictEqual([])
    expect(existsSync(profileFile('shop'))).toBe(true)
    expect(store.list().map((each) => each.id)).toStrictEqual([project.id])
  })

  it('the nearest entry names no Profile: refused, and the Profile of the folder above or beside it is not taken', async () => {
    const mono = makeRepo(join(scratch, 'mono'))
    const inner = makeRepo(join(mono, 'packages', 'inner'))
    await connect('mono', 'full', null, [mono])
    const project = await listed(inner)
    removeTestTree(inner)
    const nameless = /an entry of the gate registry of this Machine for this path names no Profile, .*Nothing was removed\. Name the Profile in that entry/
    editRegistry((repos) => [...repos, { key: 'inner', match: inner }])
    await refusesAll(project, nameless)
    // The same path twice, once with a Profile and once without.
    editRegistry(() => [{ key: 'one', match: inner, profile: 'mono' }, { key: 'two', match: inner }])
    await refusesAll(project, nameless)
  })

  it('an entry without a Profile inside the missing folder: the folder is not the common one of the others, refused', async () => {
    const pair = join(scratch, 'pair')
    const one = makeRepo(join(pair, 'one'))
    const two = makeRepo(join(pair, 'two'))
    await connect('pair', 'silent', null, [one, two])
    const project = await listed(realpathSync.native(pair))
    removeTestTree(pair)
    expect(await removalPreview(deps(), project.id)).toMatchObject({ status: 'ready', profile: 'pair' })
    editRegistry((repos) => [...repos, { key: 'three', match: join(realpathSync.native(scratch), 'pair', 'three') }])
    await refusesAll(project, /no Profile in the gate registry of this Machine has this path/)
  })

  // Windows has no such permission bits, and root reads everything.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('a folder that cannot be read is not a missing one: the gate registry is not asked, refused', async () => {
    const locked = join(scratch, 'locked')
    const shop = makeRepo(join(locked, 'shop'))
    await connect('shop', 'full', null, [shop])
    const project = await listed(shop)
    chmodSync(locked, 0o000)
    try {
      expect(folderMissing(shop)).toBe(false)
      await refusesAll(project, /^The Harness could not tell which Profile .*shop has: /)
    } finally {
      chmodSync(locked, 0o755)
    }
  })

  it('a file in the place of a folder above it: the folder is missing', async () => {
    const shop = makeRepo(join(scratch, 'code', 'shop'))
    await connect('shop', 'full', null, [shop])
    const project = await listed(shop)
    removeTestTree(join(scratch, 'code'))
    writeFileSync(join(scratch, 'code'), '')
    expect(await removalPreview(deps(), project.id)).toMatchObject({ status: 'ready', profile: 'shop', folderMissing: true })
  })

  it('a missing folder is found whichever way its accents are written, in the registry or in the list', () => {
    const [composed, decomposed] = [join(scratch, 'gone', 'caf\u00e9'), join(scratch, 'gone', 'cafe\u0301')]
    expect(profilesOfPath([{ match: decomposed, profile: 'shop' }], composed)).toStrictEqual(['shop'])
    expect(profilesOfPath([{ match: composed, profile: 'shop' }], decomposed)).toStrictEqual(['shop'])
  })

  it('another Profile than the one the dialog showed is not removed', async () => {
    const shop = makeRepo(join(scratch, 'shop'))
    await connect('shop', 'full', null, [shop])
    await connect('other', 'full', null, [makeRepo(join(scratch, 'other'))])
    const project = await listed(shop)
    removeTestTree(shop)
    const asked = await shown(project.id)
    // The path went to another Profile while the dialog was open.
    editRegistry((repos) => repos.filter((entry) => entry.profile === 'other').map((entry) => ({ ...entry, match: shop })))
    const before = harnessState()
    const result = await removeConfirmed(deps(), project.id, asked)
    expect(result.status === 'refused' && result.reason).toMatch(/^The Project has the Profile other now, and the dialog showed shop\. Nothing was removed\./)
    expect(log).toStrictEqual([])
    expect(harnessState()).toStrictEqual(before)
  })

  it('Silent mode: tickets in the default Workflow folder are refused as with a folder that is there, and stay on disk', async () => {
    const shop = makeRepo(join(scratch, 'shop'))
    await connect('shop', 'silent', null, [shop])
    const workflow = join(harnessHome, 'projects', 'shop', 'workflow')
    writeFileSync(join(workflow, '01-ticket.md'), '# 01\n')
    const project = await listed(shop)
    removeTestTree(shop)
    const before = harnessState()
    expect(await removalPreview(deps(), project.id)).toMatchObject({ status: 'ready', folderMissing: true, workflowFolder: { path: workflow, inside: true, holdsFiles: true } })
    const result = await removeProject(deps([{ sessionId: 'inside', cwd: shop }]), project.id)
    expect(result).toStrictEqual({ status: 'refused', reason: expect.stringMatching(/holds the project's own files \(its tickets\)\. worfy does not delete them.*Nothing was removed\.$/) as unknown as string, workflowFolder: workflow })
    expect(log).toStrictEqual([])
    expect(harnessState()).toStrictEqual(before)
  })

  it('Silent mode over several repositories, all gone: found by their common folder; a Workflow folder the person chose stays', async () => {
    const pair = join(scratch, 'pair')
    const one = makeRepo(join(pair, 'one'))
    const two = makeRepo(join(pair, 'two'))
    const chosen = join(scratch, 'tickets')
    mkdirSync(chosen)
    writeFileSync(join(chosen, '01-ticket.md'), '# 01\n')
    await connect('pair', 'silent', realpathSync.native(chosen), [one, two])
    const project = await listed(realpathSync.native(pair))
    removeTestTree(pair)
    expect(await removalPreview(deps(), project.id)).toMatchObject({ status: 'ready', profile: 'pair', folderMissing: true, paths: [one, two], workflowFolder: { inside: false, holdsFiles: true } })
    expect(await removeProject(deps(), project.id)).toStrictEqual({ status: 'removed', notes: [] })
    expect(registry()).toStrictEqual([])
    expect(readFileSync(join(chosen, '01-ticket.md'), 'utf8')).toBe('# 01\n')
  })

  it('a registry path through a link and in another letter case is the same missing folder; one that differs by a name is not', async () => {
    const real = join(scratch, 'code')
    mkdirSync(real)
    symlinkSync(real, join(scratch, 'link'), 'junction')
    const gone = join(real, 'Shop')
    const entry = (match: string) => [{ match, profile: 'shop' }]
    expect(profilesOfPath(entry(join(scratch, 'link', 'Shop')), gone)).toStrictEqual(['shop'])
    expect(profilesOfPath(entry(join(real, 'Shop-2')), gone)).toStrictEqual([])
    expect(profilesOfPath(entry(`${gone}${sep}`), gone)).toStrictEqual(['shop'])
    // A name beside the missing one tells whether this disk ignores letter case.
    mkdirSync(join(real, 'beside'))
    const ignoresCase = existsSync(join(real, 'BESIDE'))
    expect(profilesOfPath(entry(join(real, 'shop')), gone)).toStrictEqual(ignoresCase ? ['shop'] : [])
    expect(profilesOfPath([...entry(gone), { match: join(real, 'shop'), profile: 'lower' }], gone)).toStrictEqual(ignoresCase ? ['shop', 'lower'] : ['shop'])
  })

  it('a Profile over several repositories is the folder\'s own only when this is their common folder', () => {
    const [suite, other] = [join(scratch, 'suite'), join(scratch, 'elsewhere')]
    const over = (...matches: string[]) => matches.map((match) => ({ match, profile: 'suite' }))
    expect(profilesOfPath(over(join(suite, 'a'), join(suite, 'b', 'c')), suite)).toStrictEqual(['suite'])
    expect(profilesOfPath(over(join(suite, 'a', 'one'), join(suite, 'a', 'two')), suite)).toStrictEqual([])
    expect(profilesOfPath(over(join(suite, 'a'), other), suite)).toStrictEqual([])
    // A repository of another Profile in it: the folder is nobody's, as bin/profile says too.
    expect(profilesOfPath([...over(join(suite, 'a'), join(suite, 'b')), { match: join(suite, 'x'), profile: 'x' }], suite)).toStrictEqual([])
  })

  it.runIf(process.platform === 'win32')('on Windows the registry path may be written with / and in another letter case', () => {
    const gone = join(scratch, 'Shop')
    expect(profilesOfPath([{ match: gone.replaceAll('\\', '/').toUpperCase(), profile: 'shop' }], gone)).toStrictEqual(['shop'])
  })
})

describe('ProjectRemover', () => {
  it('a second call for the same Project while one runs gets that one\'s answer; the script runs once', async () => {
    const shop = makeRepo(join(scratch, 'shop'))
    await connect('shop', 'full', null, [shop])
    const project = await listed(shop)
    const remover = new ProjectRemover(() => Promise.resolve(deps()))
    const [first, second] = await Promise.all([remover.remove(project.id, { profile: 'shop', folderMissing: false, paths: [shop] }), remover.remove(project.id, { profile: 'shop', folderMissing: false, paths: [shop] })])
    expect(first).toStrictEqual({ status: 'removed', notes: [] })
    expect(second).toBe(first)
    expect(log.filter((line) => line.startsWith('project-connect'))).toStrictEqual(['project-connect --remove shop'])
  })
})

// Windows refuses to rename a folder while a handle inside it is open (EPERM), and `project-connect
// --remove` renames the Profile folder first. A Silent Project's Workflow folder lies in that folder,
// and worfy watches it twice: the Tickets (link-safe-watch.ts on Windows) and the documents (one
// recursive fs.watch). The Harness here acts as Windows would: while any of worfy's watches holds a
// folder inside the Profile folder, it refuses with the words Windows CI showed, and removes nothing.
describe('Remove project of a Silent Project that worfy watches (the Windows rename rule)', () => {
  const EPIC_JSON = JSON.stringify({ ref: null, epics: [], tickets: [] })

  const insideOf = (folder: string) => (path: string) => path === folder || path.startsWith(`${folder}${sep}`)
  const watchesInside = (folder: string): string[] => [...openWatches.values()].filter(insideOf(folder))

  /** The real script, refused as Windows refuses it while a watch holds a folder inside `profileDir`. */
  const windowsConnect = (profileDir: string): ConnectScript => (args, stdin) => {
    const held = watchesInside(profileDir)
    if (held.length === 0) return realConnect(args, stdin)
    const message = `EPERM: operation not permitted, rename '${profileDir}' -> '${join(harnessHome, '.remove-test', 'profile')}' (held: ${held.join(', ')}); the removal was rolled back`
    return Promise.resolve({ code: 1, stdout: JSON.stringify({ ok: false, errors: [{ path: '', kind: 'write', message }] }), stderr: '' })
  }

  async function until(what: string, ready: () => boolean): Promise<void> {
    for (let tries = 0; !ready(); tries += 1) {
      if (tries > 200) throw new Error(`timed out waiting for ${what}`)
      await new Promise((done) => setTimeout(done, 25))
    }
  }

  /** The app's two hubs over the Silent Project `shop`, opened as a window opens them, and the removal's parts with the app's hold of them. */
  async function watched(connectScript: (profileDir: string) => ConnectScript): Promise<{ project: { id: string; name: string; path: string }; profileDir: string; workflowHub: WorkflowHub; docsHub: DocsHub; removal: ProjectRemovalDeps }> {
    const shop = makeRepo(join(scratch, 'shop'))
    await connect('shop', 'silent', null, [shop])
    const project = await listed(shop)
    const profileDir = join(harnessHome, 'projects', 'shop')
    const workflow = join(profileDir, 'workflow')
    expect(existsSync(workflow)).toBe(true)
    const workflowHub = new WorkflowHub({
      claudeHome: join(home, '.claude'),
      env: () => Promise.resolve({}),
      run: () => Promise.resolve(EPIC_JSON),
      layout: (root) => Promise.resolve({ root, mode: 'silent', workflowFolder: workflow, ticketsRoot: workflow, repos: [], workspace: null, reason: null, failed: false }),
      ticketsWatch: 'links-read-first',
    })
    const docsHub = new DocsHub({ debounceMs: 20 })
    cleanups.push(() => workflowHub.closeAll(), () => docsHub.closeAll())
    await workflowHub.open(project.path, { id: 'window', send: () => undefined })
    await docsHub.open(project.id, workflow, { id: 'window', send: () => undefined })
    await until('the watches of the Workflow folder', () => watchesInside(profileDir).length >= 2)
    const base = deps([], connectScript(profileDir))
    const removal: ProjectRemovalDeps = {
      ...base,
      // As src/main/ipc/projects.ts holds them.
      holdWatches: async (projects) => {
        const holds = await Promise.all(projects.flatMap((each) => [workflowHub.hold(each.path), docsHub.hold(each.id)]))
        return async () => {
          await Promise.all(holds.map((watchAgain) => watchAgain()))
        }
      },
    }
    return { project, profileDir, workflowHub, docsHub, removal }
  }

  const cleanups: (() => Promise<void>)[] = []
  afterEach(async () => {
    await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()))
  })

  it('closes the Tickets and documents watches before the Harness renames the Profile folder: the removal succeeds and the folder connects again', async () => {
    const { project, profileDir, workflowHub, removal } = await watched(windowsConnect)
    const result = await removeProject(removal, project.id)
    expect(result).toStrictEqual({ status: 'removed', notes: [] })
    expect(existsSync(profileDir)).toBe(false)
    expect(registry()).toStrictEqual([])
    expect(store.list()).toStrictEqual([])
    // The window still holds its subscription; the hub follows the folder again.
    expect(workflowHub.roots).toStrictEqual([project.path])
    await connect('shop', 'silent', null, [project.path])
    expect(registry().map((entry) => entry.profile)).toStrictEqual(['shop'])
  })

  // Not on Windows: it does not rename a folder worfy watches.
  it.skipIf(process.platform === 'win32')('a watched Project whose folder was moved away is removed too, and its watches do not stop the Harness', async () => {
    const { project, profileDir, removal } = await watched(windowsConnect)
    renameSync(project.path, join(scratch, 'moved'))
    expect(await removeProject(removal, project.id)).toStrictEqual({ status: 'removed', notes: [] })
    expect(existsSync(profileDir)).toBe(false)
    expect(store.list()).toStrictEqual([])
    await connect('shop', 'silent', null, [realpathSync.native(join(scratch, 'moved'))])
  })

  it.each(['EPERM', 'EBUSY'])('a rename refused with %s names the folder Windows keeps open and what to close', async (code) => {
    const shop = makeRepo(join(scratch, 'shop'))
    await connect('shop', 'silent', null, [shop])
    const project = await listed(shop)
    const profileDir = join(harnessHome, 'projects', 'shop')
    const message = `${code}: operation not permitted, rename '${profileDir}' -> '${join(harnessHome, '.remove-x', 'profile')}'; the removal was rolled back`
    const refusing: ConnectScript = () => Promise.resolve({ code: 1, stdout: JSON.stringify({ ok: false, errors: [{ path: '', kind: 'write', message }] }), stderr: '' })
    const result = await removeProject(deps([], refusing), project.id)
    expect(result.status === 'refused' && result.reason).toBe(
      `The Harness did not remove the Profile shop, so the Project stays in the list: ${message}. Windows keeps a folder inside ${profileDir} open: close Terminals or programs working in it and try again.`,
    )
    expect(store.list().map((each) => each.id)).toStrictEqual([project.id])
  })

  it('another refusal than a rename gets no sentence about Windows', async () => {
    const shop = makeRepo(join(scratch, 'shop'))
    await connect('shop', 'full', null, [shop])
    const project = await listed(shop)
    const refusing: ConnectScript = () => Promise.resolve({ code: 1, stdout: JSON.stringify({ ok: false, errors: [{ path: '', kind: 'write', message: "EPERM: operation not permitted, open 'config.json'" }] }), stderr: '' })
    const result = await removeProject(deps([], refusing), project.id)
    expect(result.status === 'refused' && result.reason).toBe("The Harness did not remove the Profile shop, so the Project stays in the list: EPERM: operation not permitted, open 'config.json'")
  })

  it('the answer does not wait for the watches made again', async () => {
    const shop = makeRepo(join(scratch, 'shop'))
    await connect('shop', 'full', null, [shop])
    const project = await listed(shop)
    let asked = false
    const removal: ProjectRemovalDeps = {
      ...deps(),
      holdWatches: () =>
        Promise.resolve(() => {
          asked = true
          // The first full read of a large Project: it does not end during this test.
          return new Promise<void>(() => undefined)
        }),
    }
    const result = await Promise.race([removeProject(removal, project.id), new Promise<'waited'>((done) => setTimeout(() => done('waited'), 5000))])
    expect(result).toStrictEqual({ status: 'removed', notes: [] })
    expect(asked).toBe(true)
  })

  it('after a refusal of the Harness the watches of the Workflow folder are made again', async () => {
    const refusing: ConnectScript = () => Promise.resolve({ code: 1, stdout: JSON.stringify({ ok: false, errors: [{ path: '', kind: 'write', message: 'the commit failed; the removal was rolled back' }] }), stderr: '' })
    const { project, profileDir, workflowHub, docsHub, removal } = await watched(() => refusing)
    const result = await removeProject(removal, project.id)
    expect(result.status).toBe('refused')
    await until('the watches made again', () => watchesInside(profileDir).length >= 2)
    expect(workflowHub.roots).toStrictEqual([project.path])
    expect(docsHub.projects).toStrictEqual([project.id])
  })
})
