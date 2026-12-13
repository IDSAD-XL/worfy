// The folder of a Vendor account in the list of folders of the Machine (worfy-accounts ticket 02, the spec's Seam 2 of
// its tests). The Machine keeps a second Claude Code account and a second Codex account in its store
// (src/main/vendors/accounts-store.ts, worfy-accounts ticket 03); nothing names their folders in the environment. The
// list of folders (src/main/storage/vendor-homes.ts) adds them, so the Canvas, the rule of Resume, the Orchestrator, the
// continuation after a restart and the Masking prune find the transcript and the live process kept there, and a Session
// of that folder carries the id of its account, by which the interface shows its label.
//
// The run is not a test run for the list: WORFY_CLAUDE_HOME is unset, HOME (USERPROFILE on Windows) is a folder of the
// test, so `~/.claude` is a folder of the test, and the agent environment is a stand-in without CLAUDE_CONFIG_DIR or
// CODEX_HOME. Nothing reads the real ~/.claude or ~/.codex of the machine, and no login shell runs. The accounts are
// invented ones of example.com.
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { SessionRegistry, STATIC_CLAUDE_PARTS } from '../../src/main/agent/session'
import { ClaudeHomeRegistry, projectDirName } from '../../src/main/claude-home/registry'
import { VendorAccountStore, vendorAccountsFile } from '../../src/main/vendors/accounts-store'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import { historySessionSchema, liveSessionSchema } from '../../src/shared/ipc/claude-home'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))

// The Harness copy of this build is harness/ itself: the Claude driver's check of its hooks reads it on the fake agent.
vi.mock('../../src/main/harness/bundled', () => ({ bundledHarnessDir: () => join(import.meta.dirname, '..', '..', 'harness'), bundledHarnessVersion: () => undefined }))

const stand = vi.hoisted(() => ({ registry: null as unknown, agent: {} as Record<string, string> }))
vi.mock('../../src/main/agent/app-registry', async (original) => ({ ...(await original<object>()), sharedRegistry: () => stand.registry }))
// The agent environment the Sessions get: a stand-in that names no folder of Claude Code or Codex.
vi.mock('../../src/main/agent/env', async (original) => ({ ...(await original<object>()), agentEnv: () => Promise.resolve({ env: stand.agent, from: 'login-shell', error: null }) }))
// The process listing the check of a previous process reads (`ps`, or Win32_Process on Windows): a test sets its own,
// none runs the real one then; null keeps the module's own.
const listing = vi.hoisted(() => ({ text: null as string | null }))
vi.mock('../../src/main/agent/continuity', async (original) => {
  const real = await original<typeof import('../../src/main/agent/continuity')>()
  return { ...real, processListing: (...args: Parameters<typeof real.processListing>) => (listing.text === null ? real.processListing(...args) : Promise.resolve(listing.text)) }
})

const REPO = join(import.meta.dirname, '..', '..')
const PROJECT = 'example-acc00002'
/** A Session of the first account: its transcript in `~/.claude`. */
const FIRST = '11111111-1111-4111-8111-111111111111'
/** The Orchestrator's saved Session: a transcript in the folder of the second account, no process. */
const ORCHESTRATOR = '22222222-2222-4222-8222-222222222222'
/** A Session that runs in a terminal under the second account's folder: a transcript and its `sessions/<pid>.json`. */
const LIVE = '33333333-3333-4333-8333-333333333333'
/** A Codex thread whose rollout lies in the folder of the second Codex account. */
const THREAD = '019a0000-0000-7000-8000-0000000acc02'

let scratch: string
let repo: string
let home: string
let claudeWork: string
let codexWork: string
let workId: string
let codexWorkId: string

/** Every file and folder under `root` with its size and modification time: equal while nothing was written there. */
function snapshot(root: string): string[] {
  const out: string[] = []
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name)
      const info = statSync(path)
      out.push(`${info.isDirectory() ? 'd' : 'f'} ${path} ${info.size} ${info.mtimeMs}`)
      if (info.isDirectory()) walk(path)
    }
  }
  walk(root)
  return out
}

const line = (sessionId: string, text: string): string =>
  [
    { type: 'user', cwd: repo, sessionId, isSidechain: false, timestamp: '2026-12-09T10:00:00.000Z', message: { role: 'user', content: text } },
    { type: 'assistant', cwd: repo, sessionId, isSidechain: false, timestamp: '2026-12-09T10:00:01.000Z', message: { model: 'claude-sonnet-5', role: 'assistant', content: [{ type: 'text', text: 'Done.' }] } },
  ]
    .map((record) => `${JSON.stringify(record)}\n`)
    .join('')

beforeAll(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-account-homes-')))
  repo = join(scratch, 'repo')
  const data = join(scratch, 'data')
  home = join(scratch, 'home')
  claudeWork = join(scratch, 'claude-work')
  codexWork = join(scratch, 'codex-work')
  mkdirSync(repo)
  mkdirSync(join(data, PROJECT), { recursive: true })
  writeFileSync(join(data, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'repo', path: repo }], activeId: PROJECT }))
  // `~/.claude` of the first account: one transcript.
  mkdirSync(join(home, '.claude', 'projects', projectDirName(repo)), { recursive: true })
  writeFileSync(join(home, '.claude', 'projects', projectDirName(repo), `${FIRST}.jsonl`), line(FIRST, 'Sort the capybara list'))
  // The folder of the second Claude Code account: two transcripts and the registry file of a running process.
  const dir = join(claudeWork, 'projects', projectDirName(repo))
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${ORCHESTRATOR}.jsonl`), line(ORCHESTRATOR, 'Plan the okapi migration'))
  writeFileSync(join(dir, `${LIVE}.jsonl`), line(LIVE, 'Rename the axolotl module'))
  mkdirSync(join(claudeWork, 'sessions'))
  writeFileSync(join(claudeWork, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: LIVE, cwd: repo, status: 'idle', entrypoint: 'cli' }))
  // The folder of the second Codex account: one rollout.
  mkdirSync(join(codexWork, 'sessions', '2026', '12', '09'), { recursive: true })
  writeFileSync(join(codexWork, 'sessions', '2026', '12', '09', `rollout-2026-12-09T10-00-00-${THREAD}.jsonl`), '{}\n')

  // The Vendor accounts of the Machine, as Settings → Vendors adds them (worfy-accounts ticket 04).
  const accounts = new VendorAccountStore(vendorAccountsFile(data))
  workId = accounts.add({ vendor: 'claude', label: 'Work', folder: claudeWork, firstLabel: 'Personal' }).id
  accounts.setSignIn(workId, { email: 'work@example.com', organization: 'Example Org' })
  codexWorkId = accounts.add({ vendor: 'codex', label: 'Codex work', folder: codexWork, firstLabel: 'Codex personal' }).id

  vi.stubEnv('WORFY_CLAUDE_HOME', undefined)
  vi.stubEnv('HOME', home)
  vi.stubEnv('USERPROFILE', home)
  vi.stubEnv('CODEX_HOME', undefined)
  vi.stubEnv('CLAUDE_CONFIG_DIR', undefined)
  vi.stubEnv('WORFY_DATA_DIR', data)
  vi.stubEnv('WORFY_HARNESS_HOME', join(scratch, 'harness-home'))
  vi.stubEnv('WORFY_AGENT', 'fake')
  stand.agent = { PATH: process.env.PATH ?? '', HOME: home }
  const fake = fakeQueryFactory({ scriptsDir: join(REPO, 'test', 'fixtures', 'agent-scripts'), script: 'orchestrator' })
  const claude = claudeSessions((request) => fake(request), { model: () => null, effort: () => null })
  stand.registry = new SessionRegistry({ sessionsOf: () => claude, partsOf: () => STATIC_CLAUDE_PARTS })
})

afterAll(() => {
  ;(stand.registry as SessionRegistry).closeAll()
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

describe('the folder of a Vendor account in the list of folders of the Machine (worfy-accounts ticket 02)', () => {
  it("is in the list after the first account's folder, with the id of its account", async () => {
    const { claudeHomeFolders, claudeHomes, codexHomeFolders, codexHomes } = await import('../../src/main/storage/vendor-homes')
    expect(await claudeHomes()).toEqual([join(home, '.claude'), claudeWork])
    expect(await codexHomes()).toEqual([join(home, '.codex'), codexWork])
    expect(await claudeHomeFolders()).toEqual([
      { folder: join(home, '.claude'), account: null },
      { folder: claudeWork, account: workId },
    ])
    expect(await codexHomeFolders()).toEqual([
      { folder: join(home, '.codex'), account: null },
      { folder: codexWork, account: codexWorkId },
    ])
  })

  it('the Canvas lists the Sessions of both folders, those of the account folder with its id, and writes nothing there', async () => {
    const { claudeHomeFolders } = await import('../../src/main/storage/vendor-homes')
    const before = snapshot(claudeWork)
    const registry = new ClaudeHomeRegistry({ homes: () => claudeHomeFolders(), listWorktrees: async () => [] })
    const { live, history } = await registry.sessions({ path: repo, local: true })
    expect(live.map((session) => [session.sessionId, session.account])).toEqual([[LIVE, workId]])
    expect(history.map((session) => [session.sessionId, session.account ?? null]).sort()).toEqual(
      [
        [FIRST, null],
        [ORCHESTRATOR, workId],
        [LIVE, workId],
      ].sort(),
    )
    // The id reaches the window: the channel's schemas keep it.
    expect(liveSessionSchema.parse(live[0]).account).toBe(workId)
    expect(historySessionSchema.parse(history.find((session) => session.sessionId === LIVE)).account).toBe(workId)
    expect(snapshot(claudeWork)).toEqual(before)
  })

  it('a folder the list no longer ties to an account stops marking its Sessions with the old one (mutation-2026-12-13-r3 ticket 09)', async () => {
    // The same registry reads the list twice: first the folder belongs to account `a1`, then the list names it with no
    // account (the account was removed in Settings → Vendors, the folder stayed). The second read carries no `account`.
    let account: string | null = 'a1'
    const registry = new ClaudeHomeRegistry({ homes: async () => [{ folder: claudeWork, account }], listWorktrees: async () => [] })
    const first = await registry.sessions({ path: repo, local: true })
    expect(first.live.map((session) => [session.sessionId, session.account])).toEqual([[LIVE, 'a1']])
    account = null
    const second = await registry.sessions({ path: repo, local: true })
    expect(second.live.map((session) => [session.sessionId, session.account ?? null])).toEqual([[LIVE, null]])
    expect(second.history.map((session) => session.account ?? null)).toEqual(second.history.map(() => null))
    expect(second.history.length).toBeGreaterThan(0)
    expect((await registry.live({ path: repo, local: true })).map((session) => [session.sessionId, session.account ?? null])).toEqual([[LIVE, null]])
  })

  it("live() gives the live Session of the account folder with that account's id (mutation-2026-12-13-r3 ticket 09)", async () => {
    // Only the live Sessions, the history not read: the Project's live list must still tell the second account's
    // Session from one of the first account.
    const { claudeHomeFolders } = await import('../../src/main/storage/vendor-homes')
    const registry = new ClaudeHomeRegistry({ homes: () => claudeHomeFolders(), listWorktrees: async () => [] })
    const live = await registry.live({ path: repo, local: true })
    expect(live.map((session) => [session.sessionId, session.account])).toEqual([[LIVE, workId]])
  })

  it('the rule of Resume sees the live process in the account folder and refuses to start a second one on its transcript', async () => {
    const { knownSessions } = await import('../../src/main/agent/app-node-sessions')
    const { resumeVerdict } = await import('../../src/main/agent/resume')
    const known = await knownSessions('claude', { path: repo, local: true })
    expect(known.live.map((session) => [session.sessionId, session.account])).toEqual([[LIVE, workId]])
    const recorded = known.history.find((session) => session.sessionId === LIVE)
    expect(recorded).toMatchObject({ account: workId })
    const verdict = await resumeVerdict({ sessionId: LIVE, projectRoot: repo, live: known.live, running: [], recorded, isDirectory: async () => true })
    expect(verdict).toMatchObject({ resumable: false, reason: 'running' })
  })

  it('the Orchestrator keeps its saved Session after a restart: its transcript is found in the account folder', async () => {
    const { sharedOrchestrators } = await import('../../src/main/agent/app-orchestrators')
    const { layoutStore } = await import('../../src/main/layout/store')
    layoutStore().apply(PROJECT, { op: 'create', node: { kind: 'orchestrator', x: 40, y: 40, w: 360, h: 200, locked: true, data: { sessionId: ORCHESTRATOR, costUsd: 1 } } })
    writeFileSync(join(scratch, 'data', PROJECT, 'settings.json'), JSON.stringify({}))
    const view = await sharedOrchestrators().open(PROJECT)
    expect(view).toMatchObject({ vendor: 'claude', model: 'claude-sonnet-5', costUsd: 1 })
    const node = layoutStore().get(PROJECT).layout.nodes.find((each) => each.kind === 'orchestrator')
    expect(node?.data).toMatchObject({ sessionId: ORCHESTRATOR })
  })

  it('the continuation after a restart reads the transcript of a Session cut off in the account folder', async () => {
    const { restartCheckParts } = await import('../../src/main/agent/app-orchestrators')
    const project = { id: PROJECT, root: repo, dataDir: join(scratch, 'data', PROJECT) }
    const record = { nodeId: 'node-1', kind: 'session-node' as const, vendor: 'claude' as const, vendorSessionId: LIVE, state: 'busy' as const, queue: { items: [], held: false }, runId: null, lastEventAt: 0, continuedAt: [] }
    const transcript = await restartCheckParts().transcript(project, record)
    expect(transcript?.entries.length).toBeGreaterThan(0)
  })

  it("the continuation after a restart never takes another program's Claude Code whose parent is gone for the process worfy left behind", async () => {
    // The kill of a previous process (restartCheckParts().kill, SIGKILL) follows only `orphan: true`
    // (mutation-2026-12-13 ticket 01): a Claude Code a person started in a terminal on the same Session keeps running
    // when that terminal's window closed.
    const { restartCheckParts } = await import('../../src/main/agent/app-orchestrators')
    const project = { id: PROJECT, root: repo, dataDir: join(scratch, 'data', PROJECT) }
    const record = { nodeId: 'node-1', kind: 'session-node' as const, vendor: 'claude' as const, vendorSessionId: LIVE, state: 'busy' as const, queue: { items: [], held: false }, runId: null, lastEventAt: 0, continuedAt: [] }
    const entry = join(claudeWork, 'sessions', `${process.pid}.json`)
    const recorded = { pid: process.pid, sessionId: LIVE, cwd: repo, status: 'idle' }
    // The process of the live record is listed with no parent (pid 1 on macOS and Linux): parentState gives `orphan`.
    listing.text =
      process.platform === 'win32' ? JSON.stringify([{ ProcessId: process.pid, ParentProcessId: 1, CreationDate: null }]) : `${process.pid} 1\n`
    try {
      expect(await restartCheckParts().previous(project, record)).toEqual({ pid: process.pid, orphan: false })
      // The same record written by worfy's own Agent SDK process: it is the one left behind.
      writeFileSync(entry, JSON.stringify({ ...recorded, entrypoint: 'sdk-ts' }))
      expect(await restartCheckParts().previous(project, record)).toEqual({ pid: process.pid, orphan: true })
    } finally {
      listing.text = null
      writeFileSync(entry, JSON.stringify({ ...recorded, entrypoint: 'cli' }))
    }
  })

  it('the Masking keeps the tables of the Sessions whose history is in the account folders, and drops one whose history is nowhere', async () => {
    const { pruneMaskingTables } = await import('../../src/main/agent/app-registry')
    const asked: [string, boolean][] = []
    await pruneMaskingTables({
      pruneWithoutHistory: async (hasHistory) => {
        for (const session of [
          { vendor: 'claude' as const, id: ORCHESTRATOR },
          { vendor: 'codex' as const, id: THREAD },
          { vendor: 'claude' as const, id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' },
        ])
          asked.push([session.id, await hasHistory(session)])
        return []
      },
    })
    expect(asked).toEqual([
      [ORCHESTRATOR, true],
      [THREAD, true],
      ['cccccccc-cccc-4ccc-8ccc-cccccccccccc', false],
    ])
  })
})
