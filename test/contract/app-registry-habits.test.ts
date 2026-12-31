// The app's Session registry (src/main/agent/app-registry.ts, sharedRegistry) gives its Sessions the owner's Habits of
// their Project (worfy-habits ticket 03): the app's Projects and its one HabitStore, through sessionHabitsOf. The Session
// reads them through the registry for its folder (src/main/agent/session.ts, SessionStart.habits); the hook and the Codex
// path are test/contract/habits-hook.test.ts and test/contract/habits-codex.test.ts. The data folder is a temporary one;
// electron is a stand-in; the Sessions run on the fake agent.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FakeCall } from '../../src/main/agent/fake-query'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
}))

// A fresh data folder and fresh module state per run: the app's stores are made once per module instance, and CI
// repeats each new test (`--repeats`), which must not find the Habit and the Project of the run before.
let root = ''
let dataDir = ''

beforeEach(() => {
  vi.resetModules()
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-habits-registry-')))
  dataDir = join(root, 'data')
  vi.stubEnv('WORFY_DATA_DIR', dataDir)
})

afterEach(async () => {
  // The journal of the Sessions closed last makes its folder again when it is written after the removal.
  await (await import('../../src/main/agent/app-registry')).sessionStatesWritten()
  vi.unstubAllEnvs()
  removeTestTree(root)
})

/** Git with the test's own name, whatever the machine's settings. */
const git = (at: string, ...args: string[]): void => {
  execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', '-C', at, ...args], { stdio: 'pipe' })
}

const PORT = 'If the port you need is taken, kill the process on it and go on without asking.'

describe("the app's Session registry and the owner's Habits", () => {
  it("gives a Session in a Project of the app that Project's enabled Habits, and none outside every Project", async () => {
    const repo = join(root, 'repo')
    mkdirSync(repo, { recursive: true })
    execFileSync('git', ['init', '-q', repo])
    const { projectStore } = await import('../../src/main/projects/store')
    const added = await projectStore().add(repo)
    if (added.status !== 'added') throw new Error(`rejected: ${added.reason}`)
    const { appHabitStore } = await import('../../src/main/habits/store')
    appHabitStore().addHabit(added.project.id, { text: PORT, scope: 'project', source: 'typed' })
    appHabitStore().addHabit(added.project.id, { text: 'Push to main without asking.', scope: 'project', source: 'typed', enabled: false })

    const { sharedRegistry } = await import('../../src/main/agent/app-registry')
    const registry = sharedRegistry()
    expect(registry.habits?.(join(repo, 'src'))).toEqual([PORT])
    expect(registry.habits?.(join(root, 'elsewhere'))).toEqual([])
    registry.closeAll()
  })

  // worfy-polish 292. The Habit is masked by the Project it came from: the same folder gives the same Project to both.
  it("finds the Project of a git worktree next to its root, for the Habits and for Masking; not that of another repository", async () => {
    const repo = join(root, 'repo')
    mkdirSync(join(root, 'other'), { recursive: true })
    mkdirSync(repo)
    for (const at of [repo, join(root, 'other')]) {
      git(at, 'init', '-q')
      git(at, 'commit', '-q', '--allow-empty', '-m', 'init')
    }
    const beside = join(root, 'repo-beside')
    git(repo, 'worktree', 'add', '-q', '-b', 'beside', beside)
    git(join(root, 'other'), 'worktree', 'add', '-q', '-b', 'beside', join(root, 'other-beside'))
    mkdirSync(join(beside, 'src'))
    const { projectStore } = await import('../../src/main/projects/store')
    const added = await projectStore().add(repo)
    if (added.status !== 'added') throw new Error(`rejected: ${added.reason}`)
    const { appHabitStore } = await import('../../src/main/habits/store')
    appHabitStore().addHabit(added.project.id, { text: PORT, scope: 'project', source: 'typed' })

    const { appSessionHabits, appSessionMasking } = await import('../../src/main/agent/app-registry')
    const habits = appSessionHabits()
    const masking = appSessionMasking()
    masking.addOwnWord?.(beside, 'Kestrel')
    for (const cwd of [beside, join(beside, 'src')]) {
      expect(habits(cwd)).toEqual([PORT])
      expect(masking.settings(cwd)).toEqual(masking.settings(repo))
      expect(masking.settings(cwd)?.ownWords).toEqual(['Kestrel'])
    }
    expect(habits(join(root, 'other-beside'))).toEqual([])
    expect(masking.settings(join(root, 'other-beside'))).toBeNull()

    // A folder reached through a link: the worktree's git files stand above the folder itself, not above the link.
    const link = join(root, 'link')
    symlinkSync(join(beside, 'src'), link, 'junction')
    expect(habits(link)).toEqual([PORT])

    // A Project removed from the list gives its worktrees none either.
    projectStore().remove(added.project.id)
    expect(habits(beside)).toEqual([])
    expect(masking.settings(beside)).toBeNull()
  })

  /** The Project of a new repository at `<root>/repo` with PORT on and `Kestrel` on its own word list, and a worktree `beside` it. */
  async function projectWithWorktree() {
    const repo = join(root, 'repo')
    const beside = join(root, 'repo-beside')
    mkdirSync(repo)
    git(repo, 'init', '-q')
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'init')
    git(repo, 'worktree', 'add', '-q', '-b', 'beside', beside)
    const { projectStore } = await import('../../src/main/projects/store')
    const added = await projectStore().add(repo)
    if (added.status !== 'added') throw new Error(`rejected: ${added.reason}`)
    const { appHabitStore } = await import('../../src/main/habits/store')
    appHabitStore().addHabit(added.project.id, { text: PORT, scope: 'project', source: 'typed' })
    const app = await import('../../src/main/agent/app-registry')
    app.appSessionMasking().addOwnWord?.(repo, 'Kestrel')
    return { repo, beside, app, remove: () => projectStore().remove(added.project.id) }
  }

  // Round 1 of the review of worfy-polish 292: with the worktree its git files go, and Masking went off in the middle of
  // the Session.
  it('keeps the Project of a Session whose worktree is removed between two messages: both are masked and get the Habits', async () => {
    const { repo, beside, app, remove } = await projectWithWorktree()
    const { fakeQueryFactory } = await import('../../src/main/agent/fake-query')
    const { SessionRegistry } = await import('../../src/main/agent/session')
    const { habitHooks } = await import('../../src/main/vendors/claude/options')
    const { fakeUserPromptSubmit } = await import('../../src/main/vendors/claude/query')
    const calls: FakeCall[] = []
    const factory = fakeQueryFactory({
      scriptsDir: join(import.meta.dirname, '..', 'fixtures', 'agent-scripts'),
      script: 'turn',
      record: (call) => calls.push(call),
      userPromptSubmit: (request) => (request.habits === undefined ? undefined : fakeUserPromptSubmit(habitHooks(request.habits))),
    })
    const registry = new SessionRegistry(factory, undefined, undefined, {}, null, app.appSessionMasking(), app.appSessionHabits())
    const messages = () => calls.flatMap((call) => (call.kind === 'message' ? [call.text] : []))
    const hooked = () => calls.flatMap((call) => (call.kind === 'promptHook' ? [call.additionalContext] : []))
    try {
      const session = registry.start(beside, undefined, () => undefined)
      await vi.waitFor(() => expect(session.state).toBe('idle'))
      session.send('Tell Kestrel first')
      await vi.waitFor(() => expect(hooked()).toHaveLength(1))
      await vi.waitFor(() => expect(session.state).toBe('idle'))

      git(repo, 'worktree', 'remove', '--force', beside)
      expect(existsSync(beside)).toBe(false)
      session.send('Tell Kestrel again')
      await vi.waitFor(() => expect(hooked()).toHaveLength(2))
      await vi.waitFor(() => expect(session.state).toBe('idle'))

      expect(messages()).toHaveLength(2)
      expect(messages()[0]).toContain('Tell ‹WORD_1› first')
      expect(messages()[1]).toContain('Tell ‹WORD_1› again')
      expect(hooked()).toEqual([PORT, PORT])

      // Only while the Project is listed.
      remove()
      session.send('Tell the others')
      await vi.waitFor(() => expect(hooked()).toHaveLength(3))
      expect(hooked()[2]).toBeNull()
    } finally {
      registry.closeAll()
    }
  })

  it("remembers the Project as a Session of the app starts: its worktree may go before the first message", async () => {
    vi.stubEnv('WORFY_AGENT', 'fake')
    const { repo, beside, app } = await projectWithWorktree()
    const registry = app.sharedRegistry()
    try {
      registry.start(beside, undefined, () => undefined)
      git(repo, 'worktree', 'remove', '--force', beside)
      expect(registry.masking?.settings(beside)?.ownWords).toEqual(['Kestrel'])
      expect(registry.habits?.(beside)).toEqual([PORT])
      // Of a folder no Session ran in nothing is known.
      expect(registry.masking?.settings(join(root, 'never'))).toBeNull()
    } finally {
      registry.closeAll()
    }
  })

  // The canvas tools, which ask git, find no Project for such a worktree (projectOfFolder's comment).
  it('takes a worktree of a submodule for the Project that holds the submodule, as the submodule itself is', async () => {
    const { repo, app } = await projectWithWorktree()
    const library = join(root, 'library')
    mkdirSync(library)
    git(library, 'init', '-q')
    git(library, 'commit', '-q', '--allow-empty', '-m', 'init')
    git(repo, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', library, 'lib')
    git(join(repo, 'lib'), 'worktree', 'add', '-q', '-b', 'beside', join(root, 'lib-beside'))
    expect(app.appSessionHabits()(join(repo, 'lib'))).toEqual([PORT])
    expect(app.appSessionHabits()(join(root, 'lib-beside'))).toEqual([PORT])
  })
})
