// The app's Session registry (src/main/agent/app-registry.ts, sharedRegistry) gives its Sessions the owner's Habits of
// their Project (worfy-habits ticket 03): the app's Projects and its one HabitStore, through sessionHabitsOf. The Session
// reads them through the registry for its folder (src/main/agent/session.ts, SessionStart.habits); the hook and the Codex
// path are test/contract/habits-hook.test.ts and test/contract/habits-codex.test.ts. The data folder is a temporary one;
// electron is a stand-in, and no Session starts.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
}))

const root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-habits-registry-')))
const dataDir = join(root, 'data')
vi.stubEnv('WORFY_DATA_DIR', dataDir)

afterAll(() => {
  vi.unstubAllEnvs()
  removeTestTree(root)
})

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
})
