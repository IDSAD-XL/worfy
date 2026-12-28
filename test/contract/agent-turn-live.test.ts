// The app's own `claudeHome.agentTurn` (the default handlers of src/main/ipc/claude-home.ts) tells the worker of the
// transcript index whether the app runs the Session: the worker reads the journal of states, but does not know the
// registry, and a wait at the end of the journal goes on only for a Session that runs (worfy-polish 537). The index and
// the registry are fakes: what is held here is the wiring between them.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentTurnAnswer } from '../../src/shared/ipc/claude-home'
import { removeTestTree } from '../remove'
import { projectDir } from './claude-home-fixture'

const app = vi.hoisted(() => ({
  asked: [] as unknown[][],
  /** The Sessions the registry holds; null: it is not made yet. */
  running: null as string[] | null,
}))
vi.mock('electron', () => ({ app: { on: () => undefined, isPackaged: false, getPath: () => '' }, BrowserWindow: { getAllWindows: () => [] }, ipcMain: { handle: () => undefined } }))
vi.mock('../../src/main/usage/transcript-index/app-index', () => ({
  appTranscriptIndex: () => ({
    agentTurn: (...args: unknown[]) => {
      app.asked.push(args)
      return Promise.resolve({ found: false, vendor: 'claude', turn: null, next: null, subagents: [] } satisfies AgentTurnAnswer)
    },
  }),
}))
vi.mock('../../src/main/agent/app-registry', () => ({
  madeRegistry: () => (app.running === null ? null : { registry: { find: (id: string) => (app.running?.includes(id) === true ? { id } : undefined) } }),
}))

const SESSION = 'aaaaaaaa-0000-4000-8000-000000000537'
let base: string
let root: string
let transcript: string

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-agent-turn-live-')))
  root = join(base, 'project')
  mkdirSync(root)
  const folder = join(base, 'claude', 'projects', projectDir(root))
  mkdirSync(folder, { recursive: true })
  transcript = join(folder, `${SESSION}.jsonl`)
  writeFileSync(transcript, `${JSON.stringify({ type: 'user', isSidechain: false, sessionId: SESSION, cwd: root, uuid: 'q', timestamp: '2026-12-01T10:00:00.000Z', message: { role: 'user', content: 'Push it.' } })}\n`)
  vi.stubEnv('WORFY_CLAUDE_HOME', join(base, 'claude'))
  vi.stubEnv('WORFY_DATA_DIR', join(base, 'data'))
  vi.resetModules()
  app.asked = []
  app.running = null
})
afterEach(() => {
  vi.unstubAllEnvs()
  removeTestTree(base)
})

it.each([
  ['a Session the registry holds', [SESSION], true],
  ['a Session it does not hold', ['aaaaaaaa-0000-4000-8000-000000000001'], false],
  ['any Session before the registry is made', null, false],
])('the index is told whether the app runs %s', async (_name, running, live) => {
  app.running = running
  const { default: handlers } = await import('../../src/main/ipc/claude-home')
  const handler = handlers.find((each) => each.channel.name === 'claudeHome.agentTurn')!
  const turn = { at: Date.parse('2026-12-01T10:00:00.000Z') }
  await handler.handle({ projectRoot: root, sessionId: SESSION, turn }, { event: { sender: { id: 1 } } as never })
  expect(app.asked).toEqual([[transcript, turn, join(base, 'data', 'session-states'), live]])
})
