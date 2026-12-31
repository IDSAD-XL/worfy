// The Vendor account of a Session on a Session Node (worfy-accounts ticket 06, ADR-0125; Seam 1 of the Epic's spec):
// over the real Layout store and Session registry, on the fake agent, with a session part that records what each
// process of a Session is started with (SessionStart) — the seam where ticket 08 builds the account's folder into the
// environment. A Session records the account of its Project beside its Vendor in the Node's data; every process of it
// takes the account from that record, a Restart too, never from the Project's settings of the moment; a resume under
// another account is refused before anything starts, a scheduled run's continuation too; Fork from here between two
// accounts is refused. The accounts are made up: ids and fingerprints only, no e-mail.
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { NodeSessions, type NodeSessionsDeps } from '../../src/main/agent/node-sessions'
import { SessionRegistry, STATIC_CLAUDE_PARTS } from '../../src/main/agent/session'
import { SessionSettingsStore } from '../../src/main/agent/session-settings'
import { LayoutStore } from '../../src/main/layout/store'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import type { SessionPart, SessionStart } from '../../src/main/vendors/session'
import type { LiveSession } from '../../src/shared/ipc/claude-home'
import { FORK_REFUSALS, RESUME_LABELS, type SessionNodeView } from '../../src/shared/ipc/sessions'
import type { LayoutNode } from '../../src/shared/layout/types'
import type { SessionAccount } from '../../src/shared/vendors/account'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [] },
}))

const scriptsDir = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'fixtures', 'agent-scripts')
const PROJECT = 'demo-0000000d'
const FINISHED = 'f0000000-0000-4000-8000-0000000000f1'

const FIRST: SessionAccount = { account: 'claude-first', signInFingerprint: null }
const WORK: SessionAccount = { account: 'work-0123456789', signInFingerprint: `sha256:${'a'.repeat(64)}` }

let scratch: string
let repo: string
let registries: SessionRegistry[] = []
const layouts: LayoutStore[] = []

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-node-sessions-account-')))
  repo = join(scratch, 'repo')
  mkdirSync(repo)
  mkdirSync(join(scratch, 'data', PROJECT), { recursive: true })
  mkdirSync(join(scratch, 'claude-home'))
  vi.stubEnv('WORFY_CLAUDE_HOME', join(scratch, 'claude-home'))
})

afterEach(async () => {
  for (const registry of registries) registry.closeAll()
  registries = []
  // A layout.json written after the removal would make the folder again.
  for (const layout of layouts.splice(0)) layout.flushAll()
  vi.unstubAllEnvs()
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

interface History {
  live: LiveSession[]
  history: { sessionId: string; cwd?: string; account?: string }[]
}

/** One run of the app; `project.account` is the account the Project uses now, changed by a test as settings.json would be. */
function harness(options: { claude?: History; deps?: Partial<NodeSessionsDeps> } = {}) {
  const layout = new LayoutStore((projectId) => join(scratch, 'data', projectId), { delayMs: 0 })
  layouts.push(layout)
  const starts: SessionStart[] = []
  const inner = claudeSessions(fakeQueryFactory({ scriptsDir, script: 'turn' }), { model: () => null, effort: () => null })
  const recording: SessionPart = {
    ...inner,
    start: (opts) => (starts.push(opts), inner.start(opts)),
    resume: (id, opts) => (starts.push(opts), inner.resume(id, opts)),
  }
  const registry = new SessionRegistry({ sessionsOf: () => recording, partsOf: () => STATIC_CLAUDE_PARTS })
  registries.push(registry)
  const project = { account: WORK }
  const copied: string[] = []
  const sessions = new NodeSessions({
    layout,
    projectPath: () => repo,
    registry,
    settings: new SessionSettingsStore((projectId) => join(scratch, 'data', projectId)),
    claude: () => Promise.resolve(options.claude ?? { live: [], history: [] }),
    isDirectory: async (path) => (await stat(path).catch(() => null))?.isDirectory() === true,
    broadcast: () => undefined,
    publish: () => undefined,
    account: () => project.account,
    fork: {
      copier: () => (sessionId, _cwd, _message, keep) => {
        copied.push(sessionId)
        keep('c0000000-0000-4000-8000-0000000000c1')
        return Promise.resolve('c0000000-0000-4000-8000-0000000000c1')
      },
      live: () => undefined,
      tables: { copyTable: () => () => undefined, dropTable: () => undefined },
    },
    ...options.deps,
  })
  const nodes = (): LayoutNode[] => layout.get(PROJECT).layout.nodes
  const node = (id: string): LayoutNode => {
    const found = nodes().find((each) => each.id === id)
    if (!found) throw new Error(`no Node ${id}`)
    return found
  }
  const view = (nodeId: string): SessionNodeView | undefined => sessions.list(PROJECT).find((each) => each.nodeId === nodeId)
  const until = (nodeId: string, state: SessionNodeView['state']) => vi.waitFor(() => expect(view(nodeId)?.state).toBe(state), { timeout: ms(2000) })
  return { layout, registry, starts, project, copied, sessions, nodes, node, view, until }
}

/** A worfy Session Node whose finished Session `sessionId` was recorded under `account` (none: a Node of before the ticket). */
function savedNode(h: ReturnType<typeof harness>, sessionId: string, account?: SessionAccount): string {
  const data = { origin: 'worfy', vendor: 'claude', sessionId, ...(account === undefined ? {} : { account: account.account, ...(account.signInFingerprint === null ? {} : { signInFingerprint: account.signInFingerprint }) }) }
  const after = h.layout.apply(PROJECT, { op: 'create', node: { kind: 'session', x: 40, y: 40, w: 340, h: 220, data } })
  const created = after.layout.nodes.at(-1)
  if (created === undefined) throw new Error('no Node made')
  return created.id
}

const finished = (account?: string): History => ({ live: [], history: [{ sessionId: FINISHED, cwd: repo, ...(account === undefined ? {} : { account }) }] })

describe('a Session records the account of its Project beside its Vendor', () => {
  it('New session: the Node keeps the account id and the fingerprint, and the process starts under that account', async () => {
    const h = harness()
    const created = h.sessions.create(PROJECT)
    expect(h.node(created.nodeId).data).toStrictEqual({ origin: 'worfy', vendor: 'claude', account: WORK.account, signInFingerprint: WORK.signInFingerprint })
    await h.until(created.nodeId, 'idle')
    expect(h.starts.map((start) => start.account)).toEqual([WORK])
  })

  it('an account with no confirmed sign-in is recorded without a fingerprint', async () => {
    const h = harness()
    h.project.account = FIRST
    const created = h.sessions.create(PROJECT)
    expect(h.node(created.nodeId).data).toStrictEqual({ origin: 'worfy', vendor: 'claude', account: FIRST.account })
    await h.until(created.nodeId, 'idle')
  })

  it("every process of the Session takes the account from its record: a Restart after the Project's account changed stays under the Session's", async () => {
    const h = harness()
    const created = h.sessions.create(PROJECT)
    await h.until(created.nodeId, 'idle')
    const session = h.registry.get(h.view(created.nodeId)?.sessionId ?? '')
    session.send('hello')
    await vi.waitFor(() => expect(h.view(created.nodeId)?.sdkSessionId).not.toBeNull())
    await h.until(created.nodeId, 'idle')
    h.project.account = FIRST

    expect(await session.restart()).toEqual({ restarted: true, reason: null })
    await vi.waitFor(() => expect(h.starts).toHaveLength(2))
    expect(h.starts.map((start) => start.account)).toEqual([WORK, WORK])
    expect(session.account).toEqual(WORK)
  })
})

describe('the check before every resume (Seam 1)', () => {
  it('a Session recorded under another account than the Project uses now is refused: nothing starts, the Node stays as it is', async () => {
    const h = harness({ claude: finished() })
    const nodeId = savedNode(h, FINISHED, WORK)
    h.project.account = FIRST

    await expect(h.sessions.resume(PROJECT, FINISHED)).rejects.toThrow(RESUME_LABELS.account)
    await expect(h.sessions.start(PROJECT, nodeId)).rejects.toThrow(RESUME_LABELS.account)
    expect(await h.sessions.resumable(PROJECT, [FINISHED], true)).toEqual({ [FINISHED]: { resumable: false, reason: 'account', label: RESUME_LABELS.account } })
    expect(h.starts).toEqual([])
    expect(h.node(nodeId).data).toMatchObject({ sessionId: FINISHED, account: WORK.account })
  })

  it('the same account resumes, and the process starts under it', async () => {
    const h = harness({ claude: finished() })
    const nodeId = savedNode(h, FINISHED, WORK)
    const view = await h.sessions.resume(PROJECT, FINISHED)
    expect(view.nodeId).toBe(nodeId)
    await h.until(nodeId, 'idle')
    expect(h.starts.map((start) => start.account)).toEqual([WORK])
  })

  it('a new sign-in in the account folder ("Use this sign-in", a new fingerprint) leaves the older Sessions read-only', async () => {
    const h = harness({ claude: finished() })
    savedNode(h, FINISHED, WORK)
    h.project.account = { ...WORK, signInFingerprint: `sha256:${'b'.repeat(64)}` }
    await expect(h.sessions.resume(PROJECT, FINISHED)).rejects.toThrow(RESUME_LABELS.account)
    expect(h.starts).toEqual([])
  })

  it('a Node saved before the ticket (no account) is the first account: refused on Work, resumed on the first, then recorded', async () => {
    const h = harness({ claude: finished() })
    const nodeId = savedNode(h, FINISHED)
    await expect(h.sessions.resume(PROJECT, FINISHED)).rejects.toThrow(RESUME_LABELS.account)
    h.project.account = FIRST
    await h.sessions.resume(PROJECT, FINISHED)
    await h.until(nodeId, 'idle')
    expect(h.node(nodeId).data).toMatchObject({ sessionId: FINISHED, account: FIRST.account })
  })

  it('a Session found in the folder of account Work (a terminal) has that account: refused in a Project on the first account, resumed on Work', async () => {
    const h = harness({ claude: finished(WORK.account) })
    h.project.account = FIRST
    await expect(h.sessions.resume(PROJECT, FINISHED)).rejects.toThrow(RESUME_LABELS.account)
    h.project.account = WORK
    const view = await h.sessions.resume(PROJECT, FINISHED)
    await h.until(view.nodeId, 'idle')
    expect(h.node(view.nodeId).data).toMatchObject({ origin: 'worfy', sessionId: FINISHED, account: WORK.account, signInFingerprint: WORK.signInFingerprint })
  })

  it("a scheduled run's Session records its account; its continuation after a restart under another account is refused", async () => {
    const h = harness()
    const events = (): void => undefined
    const launch = { unattended: true }
    const started = h.sessions.startScheduled(PROJECT, { cwd: repo, vendor: 'claude', model: 'claude-sonnet-5', launch, text: 'go', events })
    expect(h.node(started.nodeId).data).toMatchObject({ account: WORK.account, signInFingerprint: WORK.signInFingerprint })
    expect(started.session.account).toEqual(WORK)
    started.session.close()
    await started.session.exited()
    await h.until(started.nodeId, 'closed')

    h.project.account = FIRST
    expect(() => h.sessions.resumeScheduled(PROJECT, { nodeId: started.nodeId, sessionId: FINISHED, cwd: repo, vendor: 'claude', launch, text: 'go on', events })).toThrow(RESUME_LABELS.account)
    expect(h.starts).toHaveLength(1)
  })
})

describe('Fork from here between accounts', () => {
  it('is refused when the source Session was recorded under another account than the Project uses now; nothing is copied', async () => {
    const h = harness({ claude: finished() })
    savedNode(h, FINISHED, WORK)
    h.project.account = FIRST
    await expect(h.sessions.fork(PROJECT, FINISHED, 'm0000000-0000-4000-8000-000000000001')).rejects.toThrow(FORK_REFUSALS.account)
    expect(h.copied).toEqual([])
    expect(h.starts).toEqual([])
  })

  it('goes on within one account, and the fork records it', async () => {
    const h = harness({ claude: finished() })
    savedNode(h, FINISHED, WORK)
    const view = await h.sessions.fork(PROJECT, FINISHED, 'm0000000-0000-4000-8000-000000000001')
    expect(h.copied).toEqual([FINISHED])
    expect(h.node(view.nodeId).data).toMatchObject({ account: WORK.account })
    await vi.waitFor(() => expect(h.starts.map((start) => start.account)).toEqual([WORK]))
  })
})
