// The app's Session registry (src/main/agent/app-registry.ts, sharedRegistry) tells its Sessions whether Auto-approval of
// their Project is All (worfy-polish ticket 497): the one seam every Session learns the mode through, by its folder, read
// from the app's settings at each call (sessionApprovesAll). And the handler that turns All on answers the permission cards
// open now, through that registry. What a Session does with it is test/contract/approve-all.test.ts. The data folder is a
// temporary one; electron is a stand-in; the Session runs on the fake agent.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import { IPC_CHANNEL_PREFIX } from '../../src/shared/ipc/channels'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

const electron = vi.hoisted(() => ({ switches: [] as string[] }))
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => process.cwd(), on: () => undefined, commandLine: { hasSwitch: (name: string) => electron.switches.includes(name) } },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
}))

let root = ''

// Fresh module state per run: the app's stores and its registry are made once per module instance.
beforeEach(() => {
  vi.resetModules()
  electron.switches = []
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-approve-all-registry-')))
  vi.stubEnv('WORFY_DATA_DIR', join(root, 'data'))
  vi.stubEnv('WORFY_AGENT', 'fake')
  vi.stubEnv('WORFY_AGENT_SCRIPT', 'permission')
})

afterEach(() => {
  vi.unstubAllEnvs()
  removeTestTree(root)
})

const git = (at: string, ...args: string[]): void => {
  execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', '-C', at, ...args], { stdio: 'pipe' })
}

/** A Project of the app at a new repository, with a worktree beside it, and the app's modules. */
async function app() {
  const repo = join(root, 'repo')
  const beside = join(root, 'repo-beside')
  mkdirSync(repo)
  git(repo, 'init', '-q')
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'init')
  git(repo, 'worktree', 'add', '-q', '-b', 'beside', beside)
  const { projectStore } = await import('../../src/main/projects/store')
  const added = await projectStore().add(repo)
  if (added.status !== 'added') throw new Error(`rejected: ${added.reason}`)
  const { appSettingsStore } = await import('../../src/main/settings/store')
  const { sharedRegistry } = await import('../../src/main/agent/app-registry')
  return { repo, beside, id: added.project.id, projects: projectStore(), settings: appSettingsStore(), registry: sharedRegistry() }
}

describe("the app's Session registry and Auto-approval All", () => {
  it('says yes for a folder of a Project at All, its worktrees included; for no other mode, folder or Project, and not under a debugging port', async () => {
    const { repo, beside, id, projects, settings, registry } = await app()
    const says = (cwd: string) => registry.approvesAll?.(cwd)
    try {
      for (const mode of ['off', 'shadow', 'on'] as const) {
        settings.setAutoApproval(id, mode)
        expect(says(repo), mode).toBe(false)
      }
      settings.setAutoApproval(id, 'all')
      expect([says(repo), says(join(repo, 'src')), says(beside)]).toEqual([true, true, true])
      expect(says(join(root, 'elsewhere'))).toBe(false)
      electron.switches = ['remote-debugging-port']
      expect(says(repo)).toBe(false)
      electron.switches = []
      projects.remove(id)
      expect(says(repo)).toBe(false)
    } finally {
      registry.closeAll()
    }
  })

  it('turning All on answers the card a Session of the Project has open, as the menu does it', async () => {
    const { repo, id, registry } = await app()
    const { registerIpc } = await import('../../src/main/ipc/index')
    const handlers = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>()
    await registerIpc({ handle: (channel, listener) => handlers.set(channel, listener) }, { modules: { './auto-approve.ts': () => import('../../src/main/ipc/auto-approve').then((module) => module.default) }, isTrustedSender: () => true })
    const set = (mode: string) => handlers.get(`${IPC_CHANNEL_PREFIX}autoApproval.set`)!({ senderFrame: { url: 'app://index.html' } } as unknown as IpcMainInvokeEvent, { projectId: id, mode })
    const events: AgentEvent[] = []
    try {
      const { DEFAULT_SETTINGS } = await import('../../src/shared/agent/settings')
      const session = registry.start(repo, undefined, (_id, event) => events.push(event), { ...DEFAULT_SETTINGS, permissionMode: 'default' })
      await vi.waitFor(() => expect(session.state).toBe('idle'), { timeout: ms(5000) })
      session.send('Build it.')
      await vi.waitFor(() => expect(session.openRequests()).toHaveLength(1), { timeout: ms(5000) })
      expect(await set('on')).toMatchObject({ ok: true })
      expect(session.openRequests()).toHaveLength(1)
      expect(await set('all')).toMatchObject({ ok: true, value: { mode: 'all' } })
      // The rest of the turn's requests go through as they come.
      await vi.waitFor(() => expect(events.some((event) => event.type === 'result')).toBe(true), { timeout: ms(5000) })
      expect(events.filter((event) => event.type === 'permission_request')).toHaveLength(1)
      expect(events.filter((event) => event.type === 'auto_approval').length).toBeGreaterThan(1)
    } finally {
      registry.closeAll()
    }
  })
})
