// The Vendor account of the Orchestrator's Session (worfy-accounts ticket 06, ADR-0125; Seam 1 of the Epic's spec), over
// the app's wiring (src/main/agent/app-orchestrators.ts): the account is the one the Project's settings.json names
// (`vendorAccounts`, worfy-accounts ticket 05) among the Machine's Vendor accounts in worfy's data folder
// (vendor-accounts.json), with the fingerprint of its sign-in. The Node's data records it beside the Vendor; a saved
// session recorded under another account is not resumed — the Orchestrator starts a new Session, as after a change of
// Vendor (ADR-0095) — and every later process of the Orchestrator (the switch to unattended and back) keeps the
// account of its record, whatever settings.json says meanwhile. Only the Session registry stands in, on Claude Code's
// fake agent. The accounts are made up: a label, a folder in the test's own temporary folder, an example.com e-mail.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { SessionRegistry, STATIC_CLAUDE_PARTS, type QueryRequest } from '../../src/main/agent/session'
import { projectDirName } from '../../src/main/claude-home/registry'
import { signInFingerprint } from '../../src/main/vendors/account'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import { DEFAULT_ACTION_TEMPLATES } from '../../src/shared/projects/action-templates'
import { removeTestTree, saveLayoutNow } from '../remove'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))

vi.mock('../../src/main/harness/bundled', () => ({ bundledHarnessDir: () => join(import.meta.dirname, '..', '..', 'harness'), bundledHarnessVersion: () => undefined }))

/** The registry the app's Orchestrators run their Sessions in, made by each test. */
const stand = vi.hoisted(() => ({ registry: null as unknown }))
vi.mock('../../src/main/agent/app-registry', async (original) => ({ ...(await original<object>()), sharedRegistry: () => stand.registry }))

const PROJECT = 'demo-00000006'
const SAVED = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const WORK_ID = 'work0123456789ab'
const WORK_SIGN_IN = { email: 'work@example.com', organization: 'Example Org' }
const WORK_PRINT = signInFingerprint('claude', WORK_SIGN_IN)

let scratch: string
let repo: string
let data: string
/** What each start of a Claude Code Session asked the fake agent for, in order. */
let requests: QueryRequest[] = []

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-app-orchestrators-account-')))
  repo = join(scratch, 'repo')
  data = join(scratch, 'data')
  mkdirSync(repo)
  mkdirSync(join(data, PROJECT), { recursive: true })
  writeFileSync(join(data, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'repo', path: repo }], activeId: PROJECT }))
  // The Machine's accounts: the first one, named, and Work in a folder of its own, confirmed signed in.
  const accounts = [
    { id: 'claude-first', vendor: 'claude', label: 'Personal', folder: null, signIn: null, addedAt: null },
    { id: WORK_ID, vendor: 'claude', label: 'Work', folder: join(scratch, 'claude-work'), signIn: WORK_SIGN_IN, addedAt: '2026-12-09T08:00:00.000Z' },
  ]
  writeFileSync(join(data, 'vendor-accounts.json'), JSON.stringify({ version: 1, accounts }))
  // A transcript of the saved session, so that it is resumable as far as Claude Code goes.
  const home = join(scratch, 'claude-home')
  const dir = join(home, 'projects', projectDirName(repo))
  mkdirSync(dir, { recursive: true })
  const lines = [
    { type: 'user', cwd: repo, sessionId: SAVED, isSidechain: false, message: { role: 'user', content: 'hello' } },
    { type: 'assistant', cwd: repo, sessionId: SAVED, isSidechain: false, message: { model: 'claude-sonnet-5', role: 'assistant', content: [{ type: 'text', text: 'Hello.' }] } },
  ]
  writeFileSync(join(dir, `${SAVED}.jsonl`), lines.map((line) => `${JSON.stringify(line)}\n`).join(''))
  vi.stubEnv('WORFY_DATA_DIR', data)
  vi.stubEnv('WORFY_CLAUDE_HOME', home)
  vi.stubEnv('WORFY_HARNESS_HOME', join(scratch, 'harness-home'))
  vi.stubEnv('WORFY_AGENT', 'fake')
  requests = []
  const fake = fakeQueryFactory({ scriptsDir: join(import.meta.dirname, '..', 'fixtures', 'agent-scripts'), script: 'orchestrator' })
  const claude = claudeSessions((request) => (requests.push(request), fake(request)), { model: () => null, effort: () => null })
  stand.registry = new SessionRegistry({ sessionsOf: () => claude, partsOf: () => STATIC_CLAUDE_PARTS })
})

afterEach(async () => {
  ;(stand.registry as SessionRegistry).closeAll()
  await saveLayoutNow()
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

/** The Project's settings.json as worfy writes it, naming `account` as its Claude Code account (none: the first). */
function writeSettings(account?: string): void {
  writeFileSync(join(data, PROJECT, 'settings.json'), JSON.stringify({ actionTemplates: DEFAULT_ACTION_TEMPLATES, ...(account === undefined ? {} : { vendorAccounts: { claude: account } }) }))
}

async function app() {
  vi.resetModules()
  const { sharedOrchestrators } = await import('../../src/main/agent/app-orchestrators')
  const { layoutStore } = await import('../../src/main/layout/store')
  const node = () => layoutStore().get(PROJECT).layout.nodes.find((each) => each.kind === 'orchestrator')
  const saved = (record: Record<string, unknown>) => layoutStore().apply(PROJECT, { op: 'create', node: { kind: 'orchestrator', x: 40, y: 40, w: 360, h: 200, locked: true, data: record } })
  const state = (): string | undefined => {
    const found = node()
    return found === undefined ? undefined : sharedOrchestrators().view(found.id)?.state
  }
  return { orchestrators: sharedOrchestrators(), node, saved, state }
}

describe("the Orchestrator's Session records its account and is checked before every resume (worfy-accounts ticket 06)", () => {
  it('a saved session recorded under the first account is not resumed on Work: a new Session starts, and its first init records Work with its fingerprint and a cost from zero', async () => {
    const h = await app()
    h.saved({ sessionId: SAVED, costUsd: 2, vendor: 'claude', account: 'claude-first' })
    writeSettings(WORK_ID)

    const view = await h.orchestrators.open(PROJECT)
    expect(view.costUsd).toBe(0)
    expect(requests.map((request) => request.resume)).toEqual([undefined])
    // Until the new session's first init the Node keeps the old one: a start that fails leaves it resumable.
    expect(h.node()?.data).toMatchObject({ sessionId: SAVED, account: 'claude-first' })

    h.orchestrators.liveSession(PROJECT)?.send('status')
    await vi.waitFor(() => expect(h.node()?.data.sessionId).not.toBe(SAVED))
    expect(h.node()?.data).toMatchObject({ vendor: 'claude', account: WORK_ID, signInFingerprint: WORK_PRINT, costUsd: 0 })
    expect(h.orchestrators.liveSession(PROJECT)?.account).toEqual({ account: WORK_ID, signInFingerprint: WORK_PRINT })
  })

  it('a saved session of a Node from before the ticket (no account) is the first account: resumed while the Project names none', async () => {
    const h = await app()
    h.saved({ sessionId: SAVED, costUsd: 2 })
    writeSettings()
    const view = await h.orchestrators.open(PROJECT)
    expect(view.costUsd).toBe(2)
    expect(requests.map((request) => request.resume)).toEqual([SAVED])
    expect(h.orchestrators.liveSession(PROJECT)?.account).toEqual({ account: 'claude-first', signInFingerprint: null })
  })

  it('a saved session of Work whose folder now holds another sign-in is not resumed either', async () => {
    const h = await app()
    h.saved({ sessionId: SAVED, costUsd: 2, account: WORK_ID, signInFingerprint: `sha256:${'b'.repeat(64)}` })
    writeSettings(WORK_ID)
    await h.orchestrators.open(PROJECT)
    expect(requests.map((request) => request.resume)).toEqual([undefined])
  })

  it("the switch to unattended and back keeps the account of the Session's record, not the one settings.json names meanwhile; New Orchestrator Session takes the new one", async () => {
    const h = await app()
    h.saved({ sessionId: SAVED, costUsd: 2, account: WORK_ID, signInFingerprint: WORK_PRINT })
    writeSettings(WORK_ID)
    await h.orchestrators.open(PROJECT)
    await vi.waitFor(() => expect(h.state()).toBe('idle'))
    expect(requests.map((request) => request.resume)).toEqual([SAVED])

    writeSettings('claude-first')
    await h.orchestrators.setUnattended(PROJECT, true)
    await vi.waitFor(() => expect(requests).toHaveLength(2))
    expect(requests[1]).toMatchObject({ resume: SAVED, unattended: true })
    // What the Limits of its events go by (LimitsByAccount.observe).
    expect(requests.map((request) => request.account)).toEqual([WORK_ID, WORK_ID])
    expect(h.orchestrators.liveSession(PROJECT)?.account).toEqual({ account: WORK_ID, signInFingerprint: WORK_PRINT })
    expect(h.orchestrators.runsUnder(PROJECT)).toEqual({ account: WORK_ID, signInFingerprint: WORK_PRINT })

    await h.orchestrators.setUnattended(PROJECT, false)
    await vi.waitFor(() => expect(requests).toHaveLength(3))
    expect(h.orchestrators.liveSession(PROJECT)?.account).toEqual({ account: WORK_ID, signInFingerprint: WORK_PRINT })

    await vi.waitFor(() => expect(h.state()).toBe('idle'))
    await h.orchestrators.newConversation(PROJECT)
    expect(requests.at(-1)?.resume).toBeUndefined()
    expect(h.orchestrators.liveSession(PROJECT)?.account).toEqual({ account: 'claude-first', signInFingerprint: null })
  })
})
