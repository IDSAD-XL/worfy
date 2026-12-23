// The approval policy of a scheduled run over several repositories (worfy-polish ticket 342; the Amendment of ADR-0098
// of 2026-12-23): the roots are exactly the run's worktrees, each checked against the list of its own repository, with
// the run's temporary folder and the scratchpad; the run's folder above them, the Project's checkouts and any other
// worktree are none; a push is judged by the repository it leaves from. With real git: a Project folder that is no
// repository, with `api` (default branch main) and `apps/web` (default branch develop) in it. One repository:
// schedule-approval-roots.test.ts.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, parse } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ApprovalRequest, Decision } from '../../src/main/agent/auto-approve/policy'
import { GIT_CONFIG_PARAMETERS, type ApprovalAt } from '../../src/main/agent/auto-approve/run-approval'
import { openScheduleApproval, type ScheduleApproval, type ScheduleApprovalOptions } from '../../src/main/schedules/approval'
import { removeTestTree } from '../remove'

const RUN = '3f2b8c1e-5a7d-4e90-8b1c-2d4f6a8c0e12'
const BRANCH = 'schedule/audit/2026-12-03-0740'

let scratch: string
let project: string
let api: string
let web: string
let data: string
/** The run's folder, and its worktrees in it. */
let folder: string
let wtApi: string
let wtWeb: string

const gitEnv = (): NodeJS.ProcessEnv => ({ ...process.env, GIT_CONFIG_GLOBAL: join(scratch, 'global-config'), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_PARAMETERS: '', XDG_CONFIG_HOME: undefined })
const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=demo', '-c', 'user.email=demo@example.invalid', '-c', 'maintenance.auto=false', ...args], { cwd, env: gitEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

function repository(root: string, branch: string): void {
  mkdirSync(root, { recursive: true })
  git(root, 'init', '-q', '-b', branch)
  writeFileSync(join(root, 'a.txt'), 'a\n')
  git(root, 'add', '.')
  git(root, 'commit', '-q', '-m', 'demo')
  git(root, 'remote', 'add', 'origin', 'https://example.invalid/demo.git')
}

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-342-policy-')))
  project = join(scratch, 'shop')
  api = join(project, 'api')
  web = join(project, 'apps', 'web')
  data = join(scratch, 'data')
  folder = join(project, '.claude', 'worktrees', 'schedule-audit-20261203-0740')
  wtApi = join(folder, 'api')
  wtWeb = join(folder, 'apps', 'web')
  mkdirSync(data)
  writeFileSync(join(scratch, 'global-config'), '')
  repository(api, 'main')
  repository(web, 'develop')
  git(api, 'worktree', 'add', '-q', '-b', BRANCH, wtApi)
  git(web, 'worktree', 'add', '-q', '-b', BRANCH, wtWeb)
})

afterEach(() => {
  removeTestTree(scratch)
})

const open = (more: Partial<ScheduleApprovalOptions> = {}): Promise<ScheduleApproval> =>
  openScheduleApproval({
    root: project,
    worktree: folder,
    repositories: [
      { repository: 'api', worktree: wtApi },
      { repository: 'apps/web', worktree: wtWeb },
    ],
    run: RUN,
    mode: () => 'on',
    dataDir: data,
    harnessHome: join(scratch, 'harness'),
    shellEnv: { ...process.env, HOME: homedir(), USERPROFILE: homedir() },
    gitEnv: gitEnv(),
    sessions: { list: () => [{ sessionId: 's', cwd: folder }] },
    ...more,
  })
const at = (approval: ScheduleApproval, more: Partial<ApprovalAt> = {}): ApprovalAt => ({ cwd: folder, scratchpad: null, sessionId: 's', started: approval.launch.environment(), ...more })
const bash = (command: string): ApprovalRequest => ({ tool: 'Bash', input: { command } })
const write = (path: string): ApprovalRequest => ({ tool: 'Write', input: { file_path: path, content: 'x' } })
const judged = (approval: ScheduleApproval, request: ApprovalRequest, more: Partial<ApprovalAt> = {}): Promise<Decision> => approval.launch.judge(request, at(approval, more))

describe('openScheduleApproval: the roots of a run over several repositories', () => {
  it('every worktree of the run is a root, wherever the Session stands: files and git there are allowed', async () => {
    const approval = await open()
    for (const worktree of [wtApi, wtWeb]) {
      for (const cwd of [folder, wtApi, wtWeb]) {
        expect(await judged(approval, write(join(worktree, 'b.txt')), { cwd }), `${worktree} from ${cwd}`).toMatchObject({ outcome: 'allow', rule: 'edit-inside-roots' })
      }
      expect(await judged(approval, bash('rm -rf build'), { cwd: worktree })).toMatchObject({ outcome: 'allow', targets: [join(worktree, 'build')] })
      expect(await judged(approval, bash('git add a.txt && git commit -m x'), { cwd: worktree })).toMatchObject({ outcome: 'allow', rule: 'git-in-wave-worktree' })
    }
    // From one worktree into the other, and from the run's folder.
    expect(await judged(approval, bash("cd '../apps/web' && git commit -m x"), { cwd: wtApi })).toMatchObject({ outcome: 'allow' })
    expect(await judged(approval, bash('cd api && git commit -m x'))).toMatchObject({ outcome: 'allow' })
    await approval.close()
  })

  it('the run\'s temporary folder and the scratchpad are roots', async () => {
    const pad = join(scratch, 'pad')
    mkdirSync(pad)
    const approval = await open()
    expect(await judged(approval, write(join(approval.runTemp, 'x')))).toMatchObject({ outcome: 'allow' })
    expect(await judged(approval, write(join(pad, 'x')), { scratchpad: pad })).toMatchObject({ outcome: 'allow' })
    expect(await judged(approval, write(join(data, 'app-settings.json')))).toMatchObject({ outcome: 'hard-deny', rule: 'hard:worfy-data' })
    await approval.close()
  })

  it('the run\'s folder above them, the Project\'s files and checkouts, and another worktree of either repository are no roots', async () => {
    const other = join(project, '.claude', 'worktrees', 'other')
    git(web, 'worktree', 'add', '-q', '-b', 'feature', other)
    const approval = await open()
    for (const path of [join(folder, 'notes.md'), join(folder, 'apps', 'notes.md'), join(project, 'AGENTS.md')]) {
      expect(await judged(approval, write(path)), path).toMatchObject({ outcome: 'park', rule: 'outside-roots' })
      expect((await judged(approval, bash(`rm -f '${path}'`))).outcome, path).toBe('park')
    }
    for (const path of [join(api, 'a.txt'), join(web, 'new', 'b.txt'), join(other, 'a.txt')]) {
      expect(await judged(approval, write(path)), path).toMatchObject({ outcome: 'hard-deny', rule: 'hard:other-worktree' })
    }
    for (const cwd of [api, web, other]) expect((await judged(approval, bash('git commit -m x'), { cwd })).outcome, cwd).toBe('hard-deny')
    await approval.close()
  })

  it('a worktree its own repository lists no more is no root, though another lists that path; the rest stay roots', async () => {
    const approval = await open()
    git(web, 'worktree', 'remove', wtWeb)
    expect((await judged(approval, write(join(wtWeb, 'b.txt')))).outcome).not.toBe('allow')
    git(api, 'worktree', 'add', '-q', '-b', 'elsewhere', wtWeb)
    expect((await judged(approval, write(join(wtWeb, 'b.txt')))).outcome).not.toBe('allow')
    expect(await judged(approval, write(join(wtApi, 'b.txt')))).toMatchObject({ outcome: 'allow' })
    await approval.close()
  })

  it('a path two repositories of the run list is a root of neither', async () => {
    const approval = await open()
    // `apps/web` still lists its worktree, whose folder went; `api` makes one of its own there.
    removeTestTree(wtWeb)
    git(api, 'worktree', 'add', '-q', '-b', 'elsewhere', wtWeb)
    expect((await judged(approval, write(join(wtWeb, 'b.txt')))).outcome).not.toBe('allow')
    expect(await judged(approval, write(join(wtApi, 'b.txt')))).toMatchObject({ outcome: 'allow' })
    await approval.close()
  })

  it('a hooks folder the config of one worktree alone names is guarded there', async () => {
    git(web, 'config', 'extensions.worktreeConfig', 'true')
    git(wtWeb, 'config', '--worktree', 'core.hooksPath', join(wtApi, 'hooks'))
    const approval = await open()
    expect(await judged(approval, write(join(wtApi, 'hooks', 'pre-commit')))).toMatchObject({ outcome: 'deny', rule: 'git-files' })
    expect(await judged(approval, write(join(wtApi, 'b.txt')))).toMatchObject({ outcome: 'allow' })
    await approval.close()
  })

  it('a worktree whose git folder is led to other shared files than its repository\'s: its git is not allowed', async () => {
    const approval = await open()
    // What git tells first, and may run a program by: no object is fetched lazily in this run.
    const started = { ...approval.launch.environment(), GIT_NO_LAZY_FETCH: '1' }
    expect(await judged(approval, bash('git status'), { cwd: wtWeb, started })).toMatchObject({ outcome: 'allow' })
    const gitDir = git(wtWeb, 'rev-parse', '--absolute-git-dir').trim()
    writeFileSync(join(gitDir, 'commondir'), join(api, '.git'))
    expect(await judged(approval, bash('git status'), { cwd: wtWeb, started })).toMatchObject({ outcome: 'park', rule: 'git-hooks' })
    await approval.close()
  })

  it('a repository whose worktrees cannot be read approves nothing', async () => {
    const approval = await open()
    renameSync(join(web, '.git'), join(scratch, 'moved-git'))
    expect(await judged(approval, write(join(wtApi, 'b.txt')))).toMatchObject({ outcome: 'deny', rule: 'no-checkouts' })
    await approval.close()
  })

  it('a worktree whose .git leads into another repository of the run is not its own: no git there is judged', async () => {
    const approval = await open()
    expect(await judged(approval, bash('git status'), { cwd: wtWeb })).toMatchObject({ outcome: 'allow' })
    // Removed first: Git for Windows hides a worktree's `.git` file, and Windows refuses to create a hidden file anew.
    unlinkSync(join(wtWeb, '.git'))
    writeFileSync(join(wtWeb, '.git'), readFileSync(join(wtApi, '.git')))
    expect(await judged(approval, bash('git status'), { cwd: wtWeb })).toMatchObject({ outcome: 'deny', rule: 'not-judged' })
    await approval.close()
  })

  it('the git of each worktree is judged by the facts of its own repository, and the hooks of every one are guarded', async () => {
    // A rebase that moves other branches only in `apps/web`; its hooks folder inside the worktree of `api`.
    git(web, 'config', 'rebase.updateRefs', 'true')
    git(web, 'config', 'core.hooksPath', join(wtApi, 'hooks'))
    const approval = await open()
    expect(await judged(approval, bash('git commit -m x'), { cwd: wtApi })).toMatchObject({ outcome: 'allow' })
    expect((await judged(approval, bash('git commit -m x'), { cwd: wtWeb })).outcome).toBe('park')
    expect(await judged(approval, write(join(wtApi, 'hooks', 'pre-commit')))).toMatchObject({ outcome: 'deny', rule: 'git-files' })
    // One of them may run a program: no object is fetched lazily in either.
    expect(approval.launch.environment()).toMatchObject({ GIT_CONFIG_PARAMETERS, GIT_NO_LAZY_FETCH: '1' })
    await approval.close()
  })

  // Links as junctions: Windows makes one without a privilege, the other systems ignore the kind.
  it('does not start with one worktree missing, foreign, behind a link, in another folder, or with a repository that is refused', async () => {
    const pair = (repo: string, worktree: string) => ({ repositories: [{ repository: 'api', worktree: wtApi }, { repository: repo, worktree }] })
    // Another repository's worktree, the Project's own checkout, and the worktree of a repository named otherwise.
    await expect(open(pair('apps/web', wtApi))).rejects.toThrow(/worktree/)
    await expect(open(pair('apps/web', web))).rejects.toThrow(/worktree/)
    git(web, 'worktree', 'add', '-q', '-b', 'feature', join(project, '.claude', 'worktrees', 'other'))
    await expect(open(pair('apps/web', join(project, '.claude', 'worktrees', 'other')))).rejects.toThrow(/worktree/)
    for (const name of ['../shop/apps/web', '/apps/web', 'apps//web', 'apps', '']) await expect(open(pair(name, wtWeb)), name).rejects.toThrow()
    await expect(open({ repositories: [] })).rejects.toThrow()
    symlinkSync(join(project, 'apps'), join(project, 'more'), 'junction')
    await expect(open(pair('more/web', wtWeb))).rejects.toThrow(/link/)
    // A `.git` in the run's folder: git and the Vendors would take it for the repository there.
    mkdirSync(join(folder, '.git'))
    await expect(open()).rejects.toThrow(/\.git/)
    renameSync(join(folder, '.git'), join(scratch, 'moved-git'))
    // A link on the way from the run's folder to a worktree.
    renameSync(join(folder, 'apps'), join(scratch, 'moved-apps'))
    symlinkSync(join(scratch, 'moved-apps'), join(folder, 'apps'), 'junction')
    await expect(open()).rejects.toThrow(/worktree/)
    unlinkSync(join(folder, 'apps'))
    await expect(open()).rejects.toThrow(/worktree/)
    expect(existsSync(join(data, 'schedule-tmp'))).toBe(false)
  })
})

describe('openScheduleApproval: the spelling of the worktrees', () => {
  // A letter and a combining breve, as an archive or an old disk leaves it: git makes the worktree with the two as one.
  it('a repository whose folder name has its accents apart runs, on a file system that takes both spellings for one', async (context) => {
    const apart = '\u0438\u0306'
    const root = join(project, apart)
    repository(root, 'main')
    if (!existsSync(join(project, apart.normalize('NFC')))) context.skip()
    const worktree = join(folder, apart)
    git(root, 'worktree', 'add', '-q', '-b', BRANCH, worktree)
    const approval = await open({ repositories: [{ repository: 'api', worktree: wtApi }, { repository: apart, worktree }] })
    for (const path of [worktree, worktree.normalize('NFC')]) expect(await judged(approval, write(join(path, 'b.txt')))).toMatchObject({ outcome: 'allow', rule: 'edit-inside-roots' })
    await approval.close()
  })
})

describe('openScheduleApproval: a push is judged by the repository it leaves from', () => {
  const answer = (approval: ScheduleApproval, command: string, cwd: string) => approval.judgePush(bash(command), at(approval, { cwd }))

  it('a push and a PR of the run\'s branch reach the owner from every worktree, in every mode', async () => {
    for (const mode of ['off', 'shadow', 'on'] as const) {
      const approval = await open({ mode: () => mode })
      for (const cwd of [wtApi, wtWeb]) {
        for (const command of ['git push', 'git push -u origin HEAD', `git push origin ${BRANCH}`, 'gh pr create --fill']) {
          expect(await answer(approval, command, cwd), `${mode} ${cwd}: ${command}`).toMatchObject({ answer: 'ask', decision: { outcome: 'park' } })
        }
      }
      for (const command of ['cd api && git push -u origin HEAD', "git -C 'apps/web' push -u origin HEAD"]) {
        expect(await answer(approval, command, folder), `${mode}: ${command}`).toMatchObject({ answer: 'ask' })
      }
      await approval.close()
    }
  })

  // The policy judges the second command in the folder `cd` leads to and, as the `cd` may fail, in the one before it: the
  // run's folder, where git finds no repository.
  it('a push after a cd on its own line, or with `;`, reaches the owner too, on Claude Code and on Codex; one that names a default branch does not', async () => {
    const approval = await open()
    const codex = (command: string): Promise<Decision> => approval.launch.judge({ tool: 'commandExecution', input: { command, cwd: folder } }, at(approval))
    for (const push of ['git push', 'git push -u origin HEAD', 'git push origin @']) {
      for (const command of [`cd api\n${push}`, `cd api; ${push}`, `cd apps/web\n${push}`, `cd 'apps/web'; ${push}`]) {
        expect(await answer(approval, command, folder), command).toMatchObject({ answer: 'ask', decision: { outcome: 'park' } })
        expect((await codex(command)).outcome, command).toBe('park')
      }
    }
    // A named destination stays as strict as it was, and so do the pushes that name no branch and still move many.
    for (const [command, rule] of [
      ['cd api\ngit push origin HEAD:main', 'git-push-default-branch'],
      ['cd api; git push origin main', 'git-push-default-branch'],
      ["cd api; git push origin 'refs/heads/*'", 'git-push-default-branch'],
      ['cd api\ngit push --force', 'git-force-push'],
      ['cd api; git push --all', 'git-push-many'],
    ] as const) {
      expect(await answer(approval, command, folder), command).toMatchObject({ answer: 'refuse', decision: { outcome: 'hard-deny', rule: `hard:${rule}` } })
      expect(await codex(command), command).toMatchObject({ outcome: 'hard-deny', rule: `hard:${rule}` })
    }
    // From no repository the default branch of every one of the run is kept, `develop` too, which is `apps/web`'s alone.
    expect(await answer(approval, 'git push origin HEAD:develop', folder)).toMatchObject({ answer: 'refuse', decision: { rule: 'hard:git-push-default-branch' } })
    // In a repository that is none of the run's git does push: its branch is not known.
    const foreign = join(scratch, 'foreign')
    repository(foreign, 'main')
    expect(await answer(approval, 'git push', foreign)).toMatchObject({ answer: 'refuse', decision: { rule: 'hard:git-push-default-branch' } })
    await approval.close()
  })

  it('from any other folder without a `.git` a push that names no branch is refused: there may be a repository the policy does not see', async () => {
    const approval = await open()
    git(scratch, 'clone', '-q', '--bare', api, join(folder, 'bare'))
    for (const command of ['cd bare && git push', 'git -C bare push', 'git clone https://example.invalid/c.git c && cd c && git push', `cd '${parse(scratch).root}'; git push`, 'cd api; git push; cd ../apps/web; git push']) {
      expect(await answer(approval, command, folder), command).toMatchObject({ answer: 'refuse', decision: { rule: 'hard:git-push-default-branch' } })
    }
    // `/` is the top of the disk, but on Windows a folder of Git Bash the policy cannot tell: the owner is asked, nothing is allowed.
    expect(await answer(approval, 'cd /; git push', folder)).toMatchObject(process.platform === 'win32' ? { answer: 'ask', decision: { outcome: 'deny', rule: 'not-judged' } } : { answer: 'refuse' })
    await approval.close()
  })

  it('the run\'s folder is told by where it leads: the `.claude` of the Project may be a link', async () => {
    renameSync(join(project, '.claude'), join(scratch, 'moved-claude'))
    symlinkSync(join(scratch, 'moved-claude'), join(project, '.claude'), 'junction')
    const real = join(scratch, 'moved-claude', 'worktrees', 'schedule-audit-20261203-0740')
    git(api, 'worktree', 'repair', join(real, 'api'))
    git(web, 'worktree', 'repair', join(real, 'apps', 'web'))
    const approval = await open()
    for (const cwd of [folder, real]) expect(await answer(approval, 'cd api; git push', cwd), cwd).toMatchObject({ answer: 'ask' })
    await approval.close()
  })

  it('a push into the default branch of its own repository is refused; the branches of the other one are not its own', async () => {
    const approval = await open()
    const refused = { answer: 'refuse', decision: { outcome: 'hard-deny', rule: 'hard:git-push-default-branch' } }
    for (const [command, cwd] of [
      ['git push origin HEAD:main', wtApi],
      ['git push origin HEAD:develop', wtWeb],
      ["cd '../apps/web' && git push origin HEAD:develop", wtApi],
      ["git -C 'apps/web' push origin HEAD:develop", folder],
    ] as const) {
      expect(await answer(approval, command, cwd), command).toMatchObject(refused)
    }
    // `develop` is checked out in `apps/web` alone: for `api` it is a name as any other.
    expect(await answer(approval, 'git push origin HEAD:develop', wtApi)).toMatchObject({ answer: 'ask' })
    // A branch another worktree of the same repository has checked out.
    git(web, 'worktree', 'add', '-q', '-b', 'feature', join(project, '.claude', 'worktrees', 'other'))
    expect(await answer(approval, 'git push origin HEAD:feature', wtWeb)).toMatchObject({ answer: 'refuse', decision: { rule: 'hard:git-other-branch' } })
    expect(await answer(approval, 'git push origin HEAD:feature', wtApi)).toMatchObject({ answer: 'ask' })
    await approval.close()
  })
})
