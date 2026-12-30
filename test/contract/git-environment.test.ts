// worfy started from a git hook, or from a shell with GIT_DIR in it, still asks the repository of the Project
// (worfy-polish ticket 549): every git of the workflow, the Sessions and the Gate goes without the variables that name
// another one. Two real repositories; the environment of this process names the second. The same for "Open in editor" is
// in shell.test.ts, for the check of worfy's own repository in autopilot.test.ts. The key of an Autopilot run, the move of
// the Harness, Work track, the runs of Schedules and the build of an Update came with ticket 593; the facts of the Chat are
// in assistant-chat-facts.test.ts, the move and its restore.mjs in harness-migrate.test.ts.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, normalize } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readOriginKey, readProjectMatchKey } from '../../src/main/autopilot/origin'
import { listGitWorktrees } from '../../src/main/claude-home/registry'
import { listWorktrees } from '../../src/main/gate/state'
import { gitTopLevel } from '../../src/main/harness/migrate/profiles'
import { gitRun } from '../../src/main/schedules/run'
import { buildEnvironment } from '../../src/main/update/build'
import { readTicketStatusChanges } from '../../src/main/work-track/ticket-status'
import { fullLayout } from '../../src/main/workflow/folder'
import { repoUrlOf, ticketWorktrees } from '../../src/main/workflow/reader'
import { gitRunner } from '../../src/main/workflow/stages'
import { WorkflowWatcher } from '../../src/main/workflow/watch'
import { removeTestTree } from '../remove'

// The real chokidar; the paths of each watch are kept.
const made = vi.hoisted(() => ({ paths: [] as string[] }))
vi.mock('chokidar', async (original) => {
  const real = await original<typeof import('chokidar')>()
  return {
    ...real,
    watch: (...args: Parameters<typeof real.watch>) => {
      made.paths.push(...[args[0]].flat())
      return real.watch(...args)
    },
  }
})

let dir: string
let repo: string
let worktree: string
let other: string

function git(cwd: string, ...args: string[]): void {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', ...args], { cwd, env, stdio: 'ignore' })
}

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-git-env-')))
  repo = join(dir, 'repo')
  other = join(dir, 'other')
  worktree = join(dir, 'ticket')
  for (const folder of [repo, other]) {
    mkdirSync(folder)
    git(folder, 'init', '-q')
    writeFileSync(join(folder, 'a.txt'), `${folder}\n`)
    git(folder, 'add', 'a.txt')
    git(folder, 'commit', '-q', '-m', 'one')
    git(folder, 'remote', 'add', 'origin', `https://github.com/example/${folder === repo ? 'mine' : 'other'}.git`)
  }
  git(repo, 'worktree', 'add', '-q', '-b', 'demo/01', worktree)
  git(other, 'worktree', 'add', '-q', '-b', 'demo/02', join(dir, 'foreign'))
  made.paths.length = 0
  vi.stubEnv('GIT_DIR', join(other, '.git'))
  vi.stubEnv('GIT_OBJECT_DIRECTORY', join(other, '.git', 'objects'))
})

afterEach(() => {
  vi.unstubAllEnvs()
  removeTestTree(dir)
})

describe('git with GIT_DIR of another repository in the environment of worfy', () => {
  it('lists the worktrees of the Project: the workflow, the Gate and the Sessions', async () => {
    expect((await ticketWorktrees(repo)).map(({ path, branch }) => [normalize(path), branch])).toEqual([[worktree, 'demo/01']])
    expect((await listWorktrees(repo)).map(({ path, branch }) => [normalize(path), branch])).toEqual([
      [repo, 'main'],
      [worktree, 'demo/01'],
    ])
    expect(await listGitWorktrees(repo)).toEqual([worktree])
  })

  it('reads the origin of the Project', async () => {
    expect(await repoUrlOf(repo)).toBe('https://github.com/example/mine')
  })

  it('finds the commits of the Project for the stages', async () => {
    expect(await gitRunner(repo, ['cat-file', '-p', 'main:a.txt'])).toEqual({ code: 0, stdout: `${repo}\n` })
  })

  it('keys an Autopilot run and a Project on two Machines by the origin of the Project', async () => {
    expect(await readOriginKey(repo)).toBe('github.com/example/mine')
    expect(await readProjectMatchKey(repo, 'mine-1')).toBe(JSON.stringify(['origin', 'github.com/example/mine', '']))
  })

  it('finds the work tree of a folder for the move of the Harness', () => {
    expect(normalize(gitTopLevel(repo) ?? '')).toBe(repo)
    expect(gitTopLevel(dir)).toBeNull()
  })

  it('reads the changes of Ticket status from the commits of the Project', async () => {
    const issues = join('.scratch', 'demo', 'issues')
    mkdirSync(join(repo, issues), { recursive: true })
    for (const status of ['open', 'done']) {
      writeFileSync(join(repo, issues, '07-a.md'), `# 07\n\nStatus: ${status}\n`)
      git(repo, 'add', '-A')
      git(repo, 'commit', '-q', '-m', status)
    }
    const changes = await readTicketStatusChanges({ repo, since: new Date(Date.now() - 86_400_000).toISOString(), finish: 'local-green' })
    expect(changes.map(({ epic, ticket, to }) => [epic, ticket, to])).toContainEqual(['demo', '07', 'done'])
  })

  it('runs the git of a Schedule in the Project', async () => {
    expect((await gitRun(process.env)(repo, ['remote', 'get-url', 'origin'])).trim()).toBe('https://github.com/example/mine.git')
  })

  it('gives the build of an Update no variable that names another repository', () => {
    expect(Object.keys(buildEnvironment(process.env)).filter((name) => name === 'GIT_DIR' || name === 'GIT_OBJECT_DIRECTORY')).toEqual([])
  })

  it('watches the branches of the Project', async () => {
    const watcher = await WorkflowWatcher.start({
      root: repo,
      claudeHome: join(dir, 'home'),
      env: () => Promise.resolve({}),
      run: () => Promise.resolve(JSON.stringify({ ref: 'main', epics: [], tickets: [] })),
      layout: (at) => Promise.resolve(fullLayout(at)),
      refsWatch: 'chokidar',
      onChange: () => undefined,
    })
    try {
      const watched = made.paths.map((path) => normalize(path))
      expect(watched.filter((path) => path.startsWith(join(repo, '.git')))).not.toEqual([])
      expect(watched.filter((path) => path.startsWith(other))).toEqual([])
    } finally {
      await watcher.close()
    }
  })
})
