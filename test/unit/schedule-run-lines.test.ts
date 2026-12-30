// The lines of a Schedule's history after its run (worfy-polish 218, points 3 and 4; the spec of worfy-schedules, the
// history line «worktree kept» with Remove worktree, and the PR of the branch, if there is one):
// - removeKeptWorktree: removes the worktree a finished run left (git: test/contract/schedule-worktree.test.ts) and
//   writes the line without it; the branch leaves the line only when it went too. A run under way, a line without a
//   kept worktree, a run that is not there and a Project worfy no longer has are refused, and git is not asked;
// - notePullRequests: a PR the PR inbox sees for the branch of a line goes on that line, once; a line of another
//   Project, another branch or with a PR already is left as it is; a URL that is not https is not written, nor a PR
//   from the fork of somebody else (worfy-polish 593).
// No git and no GitHub: the store, the Project and the worktrees are stand-ins.
import { describe, expect, it, vi } from 'vitest'
import { notePullRequests, removeKeptWorktree, type KeptRunDeps, type KeptWorktrees, type SeenPull } from '../../src/main/schedules/run'
import type { Schedule, ScheduledRun } from '../../src/shared/schedules/schedule'

const SHOP = 'shop-0000000a'
const DOCS = 'docs-0000000b'
const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ROOT = '/projects/shop'
const BASE = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'

const schedule = (n: number, projectId = SHOP): Schedule => ({ id: uuid(n), projectId, name: `schedule ${n}` }) as Schedule

const line = (n: number, over: Partial<ScheduledRun> = {}): ScheduledRun => ({
  id: uuid(1000 + n),
  plannedAt: Date.UTC(2026, 11, 4, 6, 40),
  kind: 'scheduled',
  startedAt: Date.UTC(2026, 11, 4, 6, 40),
  endedAt: Date.UTC(2026, 11, 4, 7, 21),
  outcome: { kind: 'done' },
  sessionId: `session-${n}`,
  nodeId: null,
  worktree: `${ROOT}/.claude/worktrees/schedule-audit-20261204-0740-${n}`,
  branch: `schedule/audit/2026-12-04-0740-${n}`,
  base: BASE,
  pr: null,
  ...over,
})

/** A store of `schedules` and their lines, which records each line written. */
function store(schedules: Schedule[], lines: Record<string, ScheduledRun[]>) {
  const written: { id: string; run: ScheduledRun }[] = []
  return {
    written,
    list: () => schedules,
    get: (id: string) => {
      const found = schedules.find((each) => each.id === id)
      if (found === undefined) throw new Error(`No schedule with id ${id}`)
      return found
    },
    history: (id: string) => lines[id] ?? [],
    putRun: (id: string, run: ScheduledRun) => void written.push({ id, run }),
  }
}

function worktrees(branchRemoved: boolean): KeptWorktrees & { removed: unknown[] } {
  const removed: unknown[] = []
  return {
    removed,
    removeKept: (root, kept) => {
      removed.push({ root, ...kept })
      return Promise.resolve({ branchRemoved })
    },
  }
}

describe('removeKeptWorktree', () => {
  const deps = (lines: ScheduledRun[], branchRemoved = false, project: KeptRunDeps['project'] = () => ({ name: 'shop', root: ROOT }), live: readonly string[] = [], written: readonly string[] = [], how: 'continue' | 'next start' | 'not read' = 'continue') => {
    const each = store([schedule(1)], { [uuid(1)]: lines })
    const git = worktrees(branchRemoved)
    return { each, git, deps: { store: each, project, worktrees: git, sessionLiveIn: (path: string) => live.includes(path), messageWaits: (projectId: string, nodeId: string) => written.includes(`${projectId} ${nodeId}`) && how, waitsFile: (projectId: string) => `/data/${projectId}/live-sessions.json` } satisfies KeptRunDeps }
  }

  it('refuses a folder outside <Project>/.claude/worktrees/schedule-* and a branch outside schedule/ (round 2)', async () => {
    const elsewhere = [
      line(1, { worktree: `${ROOT}/.claude/worktrees/feature-login` }),
      line(2, { worktree: `${ROOT}/.claude/worktrees/schedule-audit/../../../src` }),
      line(3, { worktree: '/projects/docs/.claude/worktrees/schedule-audit-20261204-0740' }),
      line(4, { worktree: `${ROOT}/.claude/worktrees/schedule-audit/nested` }),
      line(5, { branch: 'main' }),
    ]
    const { each, git, deps: d } = deps(elsewhere)
    for (const n of [0, 1, 2, 3]) await expect(removeKeptWorktree(d, uuid(1), elsewhere[n]!.id)).rejects.toThrow('not a worktree of a scheduled run')
    await expect(removeKeptWorktree(d, uuid(1), elsewhere[4]!.id)).rejects.toThrow('not a branch of a scheduled run')
    expect(git.removed).toEqual([])
    expect(each.written).toEqual([])
  })

  it('refuses while a live Session works in the worktree: a Needs you run a person goes on with (round 2)', async () => {
    const kept = line(1, { outcome: { kind: 'needs-you', reason: 'a request waits' } })
    const { each, git, deps: d } = deps([kept], false, undefined, [kept.worktree!])
    await expect(removeKeptWorktree(d, uuid(1), kept.id)).rejects.toThrow('A Session still works in this worktree')
    expect(git.removed).toEqual([])
    expect(each.written).toEqual([])
  })

  it('refuses while a message the person wrote before a restart waits at the Node of the run, in the Project the run went in, and says what to do (worfy-polish ticket 478)', async () => {
    const roots: Record<string, string> = { [SHOP]: ROOT, [DOCS]: '/projects/docs' }
    const kept = line(1, { projectId: DOCS, nodeId: 'node-run', worktree: '/projects/docs/.claude/worktrees/schedule-audit-20261204-0740', outcome: { kind: 'interrupted' } })
    const project: KeptRunDeps['project'] = (id) => ({ name: id, root: roots[id]! })
    const { each, git, deps: d } = deps([kept], false, project, [], [`${DOCS} node-run`])
    await expect(removeKeptWorktree(d, uuid(1), kept.id)).rejects.toThrow('A message you wrote still waits for the Session of this run: open it with Continue on its Node first')
    expect(git.removed).toEqual([])
    expect(each.written).toEqual([])
    // One of another Node, or of the same one in another Project, holds nothing back.
    await removeKeptWorktree(deps([kept], false, project, [], [`${DOCS} node-other`, `${SHOP} node-run`]).deps, uuid(1), kept.id)
  })

  it.each([
    ['its Node gets the Continue only at the next start', 'next start', 'its Node has no Continue yet: restart worfy, then open it with Continue on its Node first'],
    ['worfy cannot read whether there is one', 'not read', `worfy cannot read now whether a message you wrote waits for the Session of this run: the system refuses it the file /data/${SHOP}/live-sessions.json. Try again later`],
  ] as const)('refuses also while %s, and says so (worfy-polish ticket 521)', async (_what, how, text) => {
    const kept = line(1, { nodeId: 'node-run' })
    const { each, git, deps: d } = deps([kept], false, undefined, [], [`${SHOP} node-run`], how)
    await expect(removeKeptWorktree(d, uuid(1), kept.id)).rejects.toThrow(text)
    expect(git.removed).toEqual([])
    expect(each.written).toEqual([])
  })

  it('removes the kept worktree of a finished run; a branch with commits stays on the line', async () => {
    const kept = line(1)
    const { each, git, deps: d } = deps([kept])
    const after = await removeKeptWorktree(d, uuid(1), kept.id)
    expect(git.removed).toEqual([{ root: ROOT, path: kept.worktree, branch: kept.branch, base: BASE }])
    expect(after).toEqual({ ...kept, worktree: null })
    expect(each.written).toEqual([{ id: uuid(1), run: { ...kept, worktree: null } }])
  })

  it('a branch that went with it leaves the line too', async () => {
    const kept = line(1)
    const { each, deps: d } = deps([kept], true)
    await removeKeptWorktree(d, uuid(1), kept.id)
    expect(each.written).toEqual([{ id: uuid(1), run: { ...kept, worktree: null, branch: null } }])
  })

  it('the worktree goes from the Project the run went in, and only from there (worfy-polish ticket 465)', async () => {
    const roots: Record<string, string> = { [SHOP]: ROOT, [DOCS]: '/projects/docs' }
    const project: KeptRunDeps['project'] = (id) => (roots[id] === undefined ? null : { name: id, root: roots[id] })
    const moved = line(1, { projectId: DOCS, worktree: '/projects/docs/.claude/worktrees/schedule-audit-20261204-0740' })
    const foreign = line(2, { projectId: DOCS })
    const old = line(3)
    const { git, deps: d } = deps([moved, foreign, old], false, project)
    await removeKeptWorktree(d, uuid(1), moved.id)
    await expect(removeKeptWorktree(d, uuid(1), foreign.id)).rejects.toThrow('not a worktree of a scheduled run')
    // A line of a build before it: the Schedule's Project, as ever.
    await removeKeptWorktree(d, uuid(1), old.id)
    expect(git.removed).toMatchObject([{ root: '/projects/docs', path: moved.worktree }, { root: ROOT, path: old.worktree }])
    const gone = deps([line(4, { projectId: 'gone-0000000c' })], false, project)
    await expect(removeKeptWorktree(gone.deps, uuid(1), line(4).id)).rejects.toThrow('Project not found')
    expect(gone.git.removed).toEqual([])
  })

  it('refuses a run under way, a line without a kept worktree, a run that is not there and a Project that is gone', async () => {
    const going = line(1, { outcome: null, endedAt: null })
    const clean = line(2, { worktree: null, branch: null })
    const { each, git, deps: d } = deps([going, clean])
    await expect(removeKeptWorktree(d, uuid(1), going.id)).rejects.toThrow('The run is still going')
    await expect(removeKeptWorktree(d, uuid(1), clean.id)).rejects.toThrow('The run left no worktree')
    await expect(removeKeptWorktree(d, uuid(1), uuid(9999))).rejects.toThrow('No run')
    const gone = deps([line(3)], false, () => null)
    await expect(removeKeptWorktree(gone.deps, uuid(1), line(3).id)).rejects.toThrow('Project not found')
    expect([...git.removed, ...gone.git.removed]).toEqual([])
    expect([...each.written, ...gone.each.written]).toEqual([])
  })
})

describe('notePullRequests', () => {
  const PR = 'https://github.com/example/shop/pull/41'

  it('puts the PR of a branch on its line, once', () => {
    const mine = line(1)
    const each = store([schedule(1)], { [uuid(1)]: [mine, line(2)] })
    notePullRequests(each, SHOP, [{ headRefName: mine.branch!, url: PR }])
    expect(each.written).toEqual([{ id: uuid(1), run: { ...mine, pr: PR } }])
  })

  it('takes no PR of the same branch name from the fork of somebody else (worfy-polish ticket 593)', () => {
    const noted = (pull: Partial<SeenPull>, viewer?: string | null): string[] => {
      const mine = line(1)
      const each = store([schedule(1)], { [uuid(1)]: [mine] })
      notePullRequests(each, SHOP, [{ headRefName: mine.branch!, url: PR, ...pull }], undefined, viewer)
      return each.written.map(({ run }) => run.pr!)
    }
    expect(noted({ isCrossRepository: true, headOwner: 'stranger' }, 'octo-user')).toEqual([])
    expect(noted({ isCrossRepository: true, headOwner: null }, 'octo-user')).toEqual([])
    expect(noted({ isCrossRepository: true, headOwner: 'octo-user' }, null)).toEqual([])
    expect(noted({ isCrossRepository: true, headOwner: 'Octo-User' }, 'octo-user')).toEqual([PR])
    expect(noted({ isCrossRepository: false, headOwner: 'example' }, 'octo-user')).toEqual([PR])
    // A row that does not say whose fork it is: as before.
    expect(noted({ isCrossRepository: true }, 'octo-user')).toEqual([PR])
  })

  it('goes by the Project the run went in, not by the one its Schedule has now (worfy-polish ticket 465)', () => {
    const here = line(1, { projectId: SHOP })
    const elsewhere = line(2, { projectId: DOCS })
    const each = store([schedule(1), schedule(2, DOCS)], { [uuid(1)]: [elsewhere], [uuid(2)]: [here] })
    notePullRequests(each, SHOP, [here, elsewhere].map(({ branch }) => ({ headRefName: branch!, url: PR })))
    expect(each.written).toEqual([{ id: uuid(2), run: { ...here, pr: PR } }])
  })

  it('a history that cannot be read keeps no other from its PR (worfy-polish ticket 465)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const mine = line(1)
    const each = store([schedule(2, DOCS), schedule(1)], { [uuid(1)]: [mine] })
    const history = (id: string): ScheduledRun[] => {
      if (id === uuid(2)) throw new Error('EIO: i/o error, read')
      return each.history(id)
    }
    try {
      notePullRequests({ ...each, history }, SHOP, [{ headRefName: mine.branch!, url: PR }])
      expect(warn).toHaveBeenCalledOnce()
    } finally {
      warn.mockRestore()
    }
    expect(each.written).toEqual([{ id: uuid(1), run: { ...mine, pr: PR } }])
  })

  it('leaves a line with a PR, without a branch, of another branch or of another Project; writes no URL but https', () => {
    const withPr = line(1, { pr: 'https://github.com/example/shop/pull/7' })
    const noBranch = line(2, { worktree: null, branch: null })
    const other = line(3)
    const docs = line(4)
    const each = store([schedule(1), schedule(2, DOCS)], { [uuid(1)]: [withPr, noBranch, other], [uuid(2)]: [docs] })
    notePullRequests(each, SHOP, [
      { headRefName: withPr.branch!, url: PR },
      { headRefName: 'schedule/audit/another', url: PR },
      { headRefName: docs.branch!, url: PR },
      { headRefName: other.branch!, url: 'http://github.com/example/shop/pull/42' },
    ])
    expect(each.written).toEqual([])
  })
})
