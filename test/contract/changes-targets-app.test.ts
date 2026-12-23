// The app's own list «To» of the Changes screen (appTargets of src/main/ipc/changes.ts, worfy-polish ticket 346): the
// default is the bound Session with the newest record, whichever Vendor runs it. The stores are stand-ins; the Claude
// home is a real ClaudeHomeRegistry over a temporary folder, the Codex threads a real CodexSessionsOnCanvas over a
// history that starts no Codex.
import { mkdirSync, mkdtempSync, realpathSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HistorySession } from '../../src/main/vendors/history'
import type { InvokeHandler } from '../../src/main/ipc/index'
import { changesTargets } from '../../src/shared/ipc/changes'
import { removeTestTree } from '../remove'

const CLAUDE = '11111111-1111-4111-8111-111111111111'
const CODEX = '22222222-2222-4222-8222-222222222222'
const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

const world = vi.hoisted(() => ({ root: '', home: '', threads: (): Promise<unknown[]> => Promise.resolve([]) }))
const node = (vendor: string, sessionId: string) => ({ id: `session:${vendor}`, kind: 'session', x: 0, y: 0, w: 1, h: 1, data: { origin: 'worfy', vendor, sessionId } })
const bound = (sessionId: string) => ({ sessionId, agentId: null, target: { kind: 'ticket', epic: 'demo', num: 3 } })

vi.mock('../../src/main/layout/store', () => ({ layoutStore: () => ({ get: () => ({ layout: { nodes: [node('claude', CLAUDE), node('codex', CODEX)] } }) }) }))
vi.mock('../../src/main/layout/bindings', () => ({ bindingStore: () => ({ get: () => ({ bindings: [bound(CLAUDE), bound(CODEX)] }) }) }))
vi.mock('../../src/main/projects/store', () => ({ projectStore: () => ({ get: () => ({ path: world.root }) }) }))
vi.mock('../../src/main/storage/vendor-homes', async (original) => ({ ...(await original<object>()), claudeHomes: () => [world.home] }))
vi.mock('../../src/main/agent/app-node-sessions', () => ({ sharedNodeSessions: () => ({ list: () => [] }) }))
vi.mock('../../src/main/agent/app-orchestrators', () => ({ sharedOrchestrators: () => ({ view: () => null }) }))
vi.mock('../../src/main/ipc/autopilot', () => ({ sharedAutopilot: () => ({ running: () => false }) }))
vi.mock('../../src/main/vendors/codex/sessions-on-canvas', async (original) => {
  const actual = await original<typeof import('../../src/main/vendors/codex/sessions-on-canvas')>()
  return {
    ...actual,
    appCodexSessions: (roots: (root: string) => Promise<readonly string[]>) =>
      new actual.CodexSessionsOnCanvas({ roots, log: () => undefined, history: { list: () => world.threads() as Promise<HistorySession[]>, read: () => Promise.reject(new Error('no thread is read')) } }),
  }
})

let scratch: string

beforeEach(() => {
  // The handlers keep what they read of the app: each test loads its own.
  vi.resetModules()
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-targets-app-')))
  world.root = join(scratch, 'project')
  world.home = join(scratch, 'claude')
  mkdirSync(world.root)
})
afterEach(() => removeTestTree(scratch))

/** The transcript of the Claude Code Session, its last record `ago` ms old. */
function claudeWrote(ago: number): void {
  const dir = join(world.home, 'projects', world.root.replace(/[^A-Za-z0-9]/g, '-'))
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${CLAUDE}.jsonl`)
  const at = new Date(Date.now() - ago)
  writeFileSync(file, `${JSON.stringify({ type: 'user', sessionId: CLAUDE, cwd: world.root, timestamp: at.toISOString(), uuid: 'u1', message: { role: 'user', content: 'hello' } })}\n`)
  utimesSync(file, at, at)
}

const thread = (ago: number) => ({ id: CODEX, title: null, cwd: world.root, updatedAt: Date.now() - ago, origin: null })

async function targets() {
  const { default: handlers } = (await import('../../src/main/ipc/changes')) as { default: readonly InvokeHandler[] }
  const handler = handlers.find((each) => each.channel.name === changesTargets.name)!
  return changesTargets.output.parse(await handler.handle({ projectId: 'p', ticket: { epic: 'demo', num: 3 } } as never, {} as never))
}

it.each([
  ['Codex', 9 * DAY, MINUTE, ['session:codex', 'session:claude']],
  ['Claude Code', MINUTE, 9 * DAY, ['session:claude', 'session:codex']],
])('goes by default to the Session of %s when its record is the newest', async (_name, claudeAgo, codexAgo, order) => {
  claudeWrote(claudeAgo)
  world.threads = () => Promise.resolve([thread(codexAgo)])
  const answer = await targets()
  expect(answer.targets.map((each) => each.nodeId)).toEqual(order)
  expect(answer.targets.every((each) => each.lastAt !== null)).toBe(true)
  expect(answer.defaultNodeId).toBe(order[0])
})

it('lists both Sessions when the history of Codex cannot be read, by the times it has', async () => {
  claudeWrote(9 * DAY)
  world.threads = () => Promise.reject(new Error('codex did not start'))
  const answer = await targets()
  expect(answer.targets.map((each) => [each.nodeId, each.lastAt === null])).toEqual([
    ['session:claude', false],
    ['session:codex', true],
  ])
  expect(answer.defaultNodeId).toBe('session:claude')
})
