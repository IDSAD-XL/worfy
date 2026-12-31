// The places of the app that find the Project of a Session's folder (projectOfFolder, worfy-polish 296): each finds that
// of a git worktree outside the Project's root, and none for a folder of no Project or a worktree of a repository that is
// no Project. The Habits and Masking are test/contract/app-registry-habits.test.ts. The data folder is a temporary one,
// electron is a stand-in, the Sessions run on the fake agent.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { QueryHandle, QueryRequest } from '../../src/main/agent/session'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

const electron = vi.hoisted(() => ({ quit: [] as (() => void)[] }))
vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getAppPath: () => process.cwd(),
    getVersion: () => '1.2.3',
    on: (event: string, listener: () => void) => void (event === 'will-quit' && electron.quit.push(listener)),
  },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
}))
vi.mock('../../src/main/harness/script-env', () => ({ harnessScriptEnv: () => Promise.resolve(process.env) }))

let root = ''
/** Another Project, listed first. */
let first: import('../../src/main/projects/store').StoredProject
/** The Project's folder, a worktree of it next to it, a worktree of a repository that is no Project, a folder of no git. */
let repo = ''
let beside = ''
let foreign = ''
let plain = ''
let project: import('../../src/main/projects/store').StoredProject
let dataDir = ''

/** Git with the test's own name, whatever the machine's settings. */
const git = (at: string, ...args: string[]): void => {
  execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', '-C', at, ...args], { stdio: 'pipe' })
}

beforeEach(async () => {
  // The app's stores are made once per module instance: new ones for each test and each repeat.
  vi.resetModules()
  electron.quit.length = 0
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-project-places-')))
  vi.stubEnv('WORFY_DATA_DIR', join(root, 'data'))
  vi.stubEnv('WORFY_CLAUDE_HOME', join(root, 'claude-home'))
  vi.stubEnv('WORFY_AGENT', 'fake')
  repo = join(root, 'repo')
  beside = join(root, 'beside')
  foreign = join(root, 'foreign')
  plain = join(root, 'plain')
  mkdirSync(plain)
  for (const [at, tree] of [
    [repo, beside],
    [join(root, 'other'), foreign],
  ] as const) {
    mkdirSync(at)
    git(at, 'init', '-q')
    git(at, 'commit', '-q', '--allow-empty', '-m', 'init')
    git(at, 'worktree', 'add', '-q', '-b', 'side', tree)
  }
  const { projectStore } = await import('../../src/main/projects/store')
  mkdirSync(join(root, 'first'))
  git(join(root, 'first'), 'init', '-q')
  const before = await projectStore().add(join(root, 'first'))
  if (before.status !== 'added') throw new Error(`rejected: ${before.reason}`)
  first = before.project
  const added = await projectStore().add(repo)
  if (added.status !== 'added') throw new Error(`rejected: ${added.reason}`)
  project = added.project
  dataDir = projectStore().dataDir(project.id)
  expect(projectStore().list().map((each) => each.id)).toEqual([first.id, project.id])
})

afterEach(async () => {
  for (const quit of electron.quit.splice(0)) quit()
  // The journal of the Sessions the quit closed makes its folder again when it is written after the removal.
  await (await import('../../src/main/agent/app-registry')).sessionStatesWritten()
  vi.doUnmock('../../src/main/agent/app-orchestrators')
  vi.doUnmock('../../src/main/agent/app-node-sessions')
  vi.doUnmock('../../src/main/integrations/session-set')
  vi.unstubAllEnvs()
  removeTestTree(root)
})

/** Puts the Project on a second Claude account, «Work», and names it; the other Project is on a third one, «Client». */
async function onWork(): Promise<string> {
  const { vendorAccountStore } = await import('../../src/main/vendors/accounts-store')
  const { addMachineVendorAccount } = await import('../../src/main/projects/accounts')
  const { projectStore } = await import('../../src/main/projects/store')
  const { writeProjectVendorAccounts } = await import('../../src/main/projects/settings')
  const work = addMachineVendorAccount(vendorAccountStore(), projectStore(), { vendor: 'claude', label: 'Work', folder: join(root, 'claude-work'), firstLabel: 'Personal' }).id
  const client = addMachineVendorAccount(vendorAccountStore(), projectStore(), { vendor: 'claude', label: 'Client', folder: join(root, 'claude-client') }).id
  writeProjectVendorAccounts(dataDir, { claude: work })
  writeProjectVendorAccounts(projectStore().dataDir(first.id), { claude: client })
  return work
}

describe('the account and the Limits', () => {
  it("a Session of a worktree outside the root is on its Project's account; one of no Project, and of a repository that is none, on no Project's", async () => {
    const work = await onWork()
    const { appClaudeAccountOfCwd } = await import('../../src/main/agent/project-limits')
    expect(appClaudeAccountOfCwd(repo)).toBe(work)
    expect(appClaudeAccountOfCwd(beside)).toBe(work)
    expect(appClaudeAccountOfCwd(plain)).toBeNull()
    expect(appClaudeAccountOfCwd(foreign)).toBeNull()
  })

  it("the Limits a Session of that worktree meets are those of its Project's account, not of the first one", async () => {
    const work = await onWork()
    const { appClaudeAccountOfCwd } = await import('../../src/main/agent/project-limits')
    const { LimitsByAccount } = await import('../../src/main/agent/limits')
    const limits = new LimitsByAccount({ dataDir: join(root, 'data'), now: () => Date.UTC(2026, 9, 5, 5, 0), watch: null, accounts: () => [] })
    const resetsAt = 1791184200
    const message = {
      type: 'rate_limit_event',
      rate_limit_info: { status: 'rejected', resetsAt, rateLimitType: 'five_hour', unifiedWindows: { five_hour: { utilization: 1, resetsAt } } },
      uuid: '00000000-0000-4000-8000-000000000009',
      session_id: '00000000-0000-4000-8000-000000000003',
    }
    const query = {
      async *[Symbol.asyncIterator]() {
        yield message
      },
    } as unknown as QueryHandle
    const play = async (cwd: string): Promise<void> => {
      for await (const each of await limits.observe(async () => query, appClaudeAccountOfCwd)({ cwd } as QueryRequest)) void each
    }
    try {
      await play(beside)
      expect(limits.of(work).snapshot().windows.five_hour?.resetsAt).toBe(resetsAt)
      expect(limits.of(null).snapshot().windows.five_hour).toBeUndefined()
      await play(foreign)
      expect(limits.of(null).snapshot().windows.five_hour?.resetsAt).toBe(resetsAt)
    } finally {
      limits.stop()
    }
  })

  it('a change of the account names and stops the Session of that worktree, by the name its Node gives it, and no other', async () => {
    const work = await onWork()
    const { sharedRegistry } = await import('../../src/main/agent/app-registry')
    const registry = sharedRegistry()
    const [claude, codex, stranger] = [beside, beside, foreign].map((cwd) => registry.start(cwd, undefined, () => undefined))
    await vi.waitFor(() => expect([claude, codex, stranger].map((session) => session?.state)).toEqual(['idle', 'idle', 'idle']))
    vi.doMock('../../src/main/agent/app-orchestrators', async (importOriginal) => ({
      ...(await importOriginal<typeof import('../../src/main/agent/app-orchestrators')>()),
      sharedOrchestrators: () => ({ liveSession: () => null, runsOn: () => 'claude' }),
    }))
    vi.doMock('../../src/main/agent/app-node-sessions', async (importOriginal) => ({
      ...(await importOriginal<typeof import('../../src/main/agent/app-node-sessions')>()),
      sharedNodeSessions: () => ({
        list: (id: string) =>
          id !== project.id
            ? []
            : [
                { sessionId: claude!.id, nodeId: 'node-p', kind: 'product', vendor: 'claude', sdkSessionId: null },
                { sessionId: codex!.id, nodeId: 'node-c', kind: 'session', vendor: 'codex', sdkSessionId: null },
              ],
      }),
    }))
    const { firstVendorAccountId } = await import('../../src/shared/vendors/account')
    const { appProjectAccounts } = await import('../../src/main/ipc/project-accounts')
    const { ProjectAccounts } = await import('../../src/main/projects/accounts')
    const accounts = appProjectAccounts()
    expect(accounts).toBeInstanceOf(ProjectAccounts)
    const personal = firstVendorAccountId('claude')
    expect(await accounts.change(project.id, 'claude', personal, [])).toEqual({ status: 'confirm', sessions: [{ sessionId: claude!.id, name: 'Product Session', node: { id: 'node-p', kind: 'session' } }] })
    expect(await accounts.change(project.id, 'claude', personal, [claude!.id])).toMatchObject({ status: 'changed', settings: { vendorAccounts: { claude: personal } } })
    expect(registry.list().map((session) => session.sessionId).sort()).toEqual([codex!.id, stranger!.id].sort())
    expect(work).not.toBe(personal)
  })

  it("the messages in the queues of the Orchestrator and of a Session Node come back with the change, and nothing stops when they cannot (worfy-polish 581)", async () => {
    await onWork()
    // Turns that go on: what is sent after them waits.
    vi.stubEnv('WORFY_AGENT_SCRIPT', 'interrupt')
    const { sharedRegistry } = await import('../../src/main/agent/app-registry')
    const registry = sharedRegistry()
    const [orchestrator, node] = [registry.start(repo, undefined, () => undefined), registry.start(repo, undefined, () => undefined)]
    for (const [session, ...texts] of [[orchestrator, 'then the docs', 'then the tests'], [node, 'and the changelog']] as const) {
      session.send('count')
      await vi.waitFor(() => expect(session.state).toBe('busy'), { timeout: ms(10_000) })
      for (const text of texts) expect(session.send(text)).toBe('queued')
    }
    vi.doMock('../../src/main/agent/app-orchestrators', async (importOriginal) => ({
      ...(await importOriginal<typeof import('../../src/main/agent/app-orchestrators')>()),
      sharedOrchestrators: () => ({ liveSession: (id: string) => (id === project.id ? orchestrator : null), nodeId: () => 'node-o', runsOn: () => 'claude' }),
    }))
    vi.doMock('../../src/main/agent/app-node-sessions', async (importOriginal) => ({
      ...(await importOriginal<typeof import('../../src/main/agent/app-node-sessions')>()),
      sharedNodeSessions: () => ({ list: (id: string) => (id === project.id ? [{ sessionId: node.id, nodeId: 'node-1', kind: 'session', vendor: 'claude', sdkSessionId: null }] : []) }),
    }))
    const { firstVendorAccountId } = await import('../../src/shared/vendors/account')
    const { appProjectAccounts } = await import('../../src/main/ipc/project-accounts')
    const change = (...rest: [take?: import('../../src/main/agent/returned-queue').TakeQueue]) => appProjectAccounts().change(project.id, 'claude', firstVendorAccountId('claude'), [orchestrator.id, node.id], ...rest)
    const waiting = () => [orchestrator, node].map((session) => session.queued().items.map((item) => item.text))
    await expect(change()).rejects.toThrow('Orchestrator: 2 messages wait in the queue')
    await expect(change((session) => { throw new Error(`hidden: ${session === node ? 'node' : 'orchestrator'}`) })).rejects.toThrow('hidden: orchestrator')
    expect(waiting()).toEqual([['then the docs', 'then the tests'], ['and the changelog']])
    expect(registry.list()).toHaveLength(2)
    // One whose process does not end: the messages do not wait for it.
    let end: () => void = () => undefined
    vi.spyOn(node, 'exited').mockReturnValue(new Promise((resolve) => (end = resolve)))
    expect(await change((_session, items) => items.map(({ text }) => ({ text, attachments: [] })))).toEqual({
      status: 'stopped',
      returned: [
        { sessionId: orchestrator.id, node: { id: 'node-o', kind: 'orchestrator' }, messages: [{ text: 'then the docs', attachments: [] }, { text: 'then the tests', attachments: [] }] },
        { sessionId: node.id, node: { id: 'node-1', kind: 'session' }, messages: [{ text: 'and the changelog', attachments: [] }] },
      ],
    })
    expect(registry.list()).toEqual([])
    const next = change()
    expect(await Promise.race([next, new Promise((resolve) => setTimeout(resolve, 20, 'waits'))])).toBe('waits')
    end()
    expect(await next).toMatchObject({ status: 'changed' })
  })
})

describe('the channels of a Session', () => {
  it("attachments go to the Project's data folder and the Project's files are attached in place; outside every Project to worfy's own", async () => {
    const { appAttachDeps } = await import('../../src/main/ipc/agent')
    const maskedDir = join(root, 'data', 'attachments', 'masked')
    expect(appAttachDeps.target(beside)).toEqual({ projectRoot: project.path, cwd: beside, attachmentsDir: join(dataDir, 'attachments'), maskedDir })
    for (const cwd of [plain, foreign]) expect(appAttachDeps.target(cwd)).toEqual({ projectRoot: null, cwd, attachmentsDir: join(root, 'data', 'attachments'), maskedDir })
  })

  it('an Autopilot command typed there is one of the Project', async () => {
    const { appChatCommands } = await import('../../src/main/ipc/agent')
    expect(appChatCommands.projectOf(beside)).toBe(project.id)
    expect(appChatCommands.projectOf(plain)).toBeNull()
    expect(appChatCommands.projectOf(foreign)).toBeNull()
  })

  it("Allow of an MCP server there takes turns with the Project's other ones", async () => {
    const { allowQueueKey } = await import('../../src/main/ipc/agent')
    expect(allowQueueKey(beside, [first, project])).toBe(project.path)
    expect(allowQueueKey(plain, [first, project])).toBe(plain)
    expect(allowQueueKey(foreign, [first, project])).toBe(foreign)
  })
})

describe('the Vendor drivers', () => {
  /** Keeps the data folder of each read of the Integrations that are on, for the Vendor it is read for. */
  function readsOfIntegrations(): string[] {
    const reads: string[] = []
    vi.doMock('../../src/main/integrations/session-set', async (importOriginal) => ({
      ...(await importOriginal<typeof import('../../src/main/integrations/session-set')>()),
      readIntegrationsOn: ({ dataDir: dir, vendor }: { dataDir: string; vendor: string }) => {
        reads.push(`${vendor} ${dir}`)
        return []
      },
    }))
    return reads
  }

  it("a Claude Session there gets the Project's Integrations", async () => {
    const reads = readsOfIntegrations()
    const { sharedRegistry } = await import('../../src/main/agent/app-registry')
    const registry = sharedRegistry()
    for (const cwd of [foreign, plain, beside]) {
      const session = registry.start(cwd, undefined, () => undefined)
      await vi.waitFor(() => expect(session.state).toBe('idle'))
    }
    expect([...new Set(reads)]).toEqual([`claude ${dataDir}`])
  })

  it("a Codex Session there gets the Project's Integrations", async () => {
    const reads = readsOfIntegrations()
    const { appCodexMcp } = await import('../../src/main/vendors/codex/mcp')
    const session = await appCodexMcp({ cwd: beside, resume: undefined, unattended: true })
    session?.close()
    expect(reads).toEqual([`codex ${dataDir}`])
    expect(await appCodexMcp({ cwd: foreign, resume: undefined, unattended: true })).toBeNull()
    expect(reads).toHaveLength(1)
  })

  it('a Codex Session there without GH_TOKEN is told in the GitHub access row of the Project', async () => {
    const { appServerOptions } = await import('../../src/main/vendors/codex/session')
    const { healthReports } = await import('../../src/main/first-run/health-reports')
    const { githubFailure } = await appServerOptions()
    const failure = vi.spyOn(healthReports(), 'reportFailure')
    githubFailure?.(foreign, 'no gh login for octo-user')
    githubFailure?.(plain, 'no gh login for octo-user')
    // gh not installed, or no answer in time: not the sign-in's fault, so the row stays (worfy-polish 436).
    githubFailure?.(beside, 'gh auth token -u octo-user failed: gh not found (gh)')
    githubFailure?.(beside, 'no gh login for octo-user')
    await vi.waitFor(() => expect(healthReports().current()?.checks).toMatchObject([{ id: 'github-access', project: { id: project.id } }]))
    expect(failure.mock.calls.map((call) => call[2])).toEqual(['A Codex Session started without GH_TOKEN: no gh login for octo-user'])
  })

  it("a Product Session there keeps «Always allow» in the Project's settings", async () => {
    const { projectProductWriteList } = await import('../../src/main/vendors/claude/query')
    const { readProjectSettings } = await import('../../src/main/projects/settings')
    const folder = join(repo, 'context')
    projectProductWriteList(beside)?.add(folder)
    expect(readProjectSettings(dataDir).productWriteFolders).toEqual([folder])
    expect(projectProductWriteList(plain)).toBeNull()
    expect(projectProductWriteList(foreign)).toBeNull()
  })
})

describe('the Assistant and the Asks', () => {
  it('an event of a Session there is of the Project (projectOfPath)', async () => {
    const { projectOfPath } = await import('../../src/main/assistant/core/sources')
    expect(projectOfPath([first, project], beside)).toBe(project.id)
    expect(projectOfPath([first, project], plain)).toBeNull()
    expect(projectOfPath([first, project], foreign)).toBeNull()
  })
})
