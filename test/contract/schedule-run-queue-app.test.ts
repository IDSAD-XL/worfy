// What a person wrote in the Session of a scheduled run before a restart, in the wiring of the app (worfy-polish ticket 478):
// the start of the Schedules puts it back at the Node of a run that no line goes on with, and the app's Node Sessions let the
// file go once the Session has it. The app's own registry, Node Sessions, Layout and record of live Sessions over a data
// folder of the test, with the fake agent. The rules themselves are in schedule-run-handover.test.ts.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DEFAULT_ACTION_TEMPLATES } from '../../src/shared/projects/action-templates'
import { removeTestTree, saveLayoutNow } from '../remove'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => process.cwd(), getVersion: () => '0.0.0', getPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  Notification: {},
  ipcMain: {},
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
  powerMonitor: {},
  shell: {},
}))

const PROJECT = 'demo-00000478'
const SESSION = '47800000-0000-4000-8000-000000000001'
let scratch: string
const file = (): string => join(scratch, 'data', PROJECT, 'live-sessions.json')

beforeEach(() => {
  vi.resetModules()
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-run-queue-')))
  const repo = join(scratch, 'repo')
  mkdirSync(repo)
  mkdirSync(join(scratch, 'data', PROJECT), { recursive: true })
  // Claude Code has the Session, so it can be opened again.
  const transcripts = join(scratch, 'claude-home', 'projects', repo.replace(/[^a-zA-Z0-9]/gu, '-'))
  mkdirSync(transcripts, { recursive: true })
  const said = { type: 'user', uuid: '47800000-0000-4000-8000-000000000002', parentUuid: null, sessionId: SESSION, cwd: repo, timestamp: '2026-12-04T07:40:00.000Z', isSidechain: false, message: { role: 'user', content: 'Audit the demo.' } }
  writeFileSync(join(transcripts, `${SESSION}.jsonl`), `${JSON.stringify(said)}\n`)
  writeFileSync(join(scratch, 'data', 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'repo', path: repo }], activeId: PROJECT }))
  writeFileSync(join(scratch, 'data', PROJECT, 'settings.json'), JSON.stringify({ actionTemplates: DEFAULT_ACTION_TEMPLATES }))
  vi.stubEnv('WORFY_DATA_DIR', join(scratch, 'data'))
  vi.stubEnv('WORFY_CLAUDE_HOME', join(scratch, 'claude-home'))
  vi.stubEnv('WORFY_HARNESS_HOME', join(scratch, 'harness-home'))
  vi.stubEnv('WORFY_AGENT', 'fake')
})
afterEach(async () => {
  await saveLayoutNow()
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

it('waits at the Node after the start of the Schedules, held once its Session is opened, and is then out of the file', async () => {
  const { layoutStore } = await import('../../src/main/layout/store')
  const { nodes: made } = layoutStore().apply(PROJECT, { op: 'create', node: { kind: 'session', x: 0, y: 0, w: 400, h: 300, data: { origin: 'worfy', vendor: 'claude' } } }).layout
  const nodeId = made[0]!.id
  const record = { nodeId, kind: 'session-node', vendor: 'claude', vendorSessionId: SESSION, state: 'busy', queue: { items: [{ text: 'and the docs', files: [], images: [] }], held: false }, runId: null, lastEventAt: 1, continuedAt: [] }
  writeFileSync(file(), JSON.stringify({ version: 1, sessions: [], runs: [record] }))
  const { sharedNodeSessions } = await import('../../src/main/agent/app-node-sessions')
  const { sharedRegistry, sharedLiveSessions } = await import('../../src/main/agent/app-registry')
  const { startSchedules } = await import('../../src/main/schedules/app')
  const nodes = sharedNodeSessions()
  const stop = startSchedules({ on: () => undefined })
  try {
    expect(nodes.list(PROJECT)).toMatchObject([{ nodeId, state: 'closed', restart: { reason: expect.stringContaining('your message waits') as string } }])
    expect(sharedLiveSessions().waitingNodes(PROJECT)).toEqual(new Set([nodeId]))

    await nodes.start(PROJECT, nodeId)
    const session = () => sharedRegistry().get(nodes.list(PROJECT)[0]!.sessionId!)
    expect(session().queued()).toEqual({ items: [expect.objectContaining({ text: 'and the docs' })], paused: true })
    await vi.waitFor(() => expect(JSON.parse(readFileSync(file(), 'utf8'))).not.toHaveProperty('runs'), { timeout: ms(5_000) })
    expect(session().queued().items).toHaveLength(1)
  } finally {
    stop()
    sharedRegistry().closeAll()
    await sharedLiveSessions().settled()
    sharedLiveSessions().stop()
  }
})

it('keeps the worktree of its run from Remove worktree while it waits; one of a Node that was removed keeps nothing', async () => {
  const repo = join(scratch, 'repo')
  execFileSync('git', ['init', '-q'], { cwd: repo, stdio: 'ignore' })
  const worktree = join(repo, '.claude', 'worktrees', 'schedule-audit-20261204-0740')
  mkdirSync(worktree, { recursive: true })
  const { layoutStore } = await import('../../src/main/layout/store')
  const { nodes: made } = layoutStore().apply(PROJECT, { op: 'create', node: { kind: 'session', x: 0, y: 0, w: 400, h: 300, data: { origin: 'worfy', vendor: 'claude' } } }).layout
  const nodeId = made[0]!.id
  const record = { nodeId, kind: 'session-node', vendor: 'claude', vendorSessionId: SESSION, state: 'busy', queue: { items: [{ text: 'and the docs', files: [], images: [] }], held: false }, runId: null, lastEventAt: 1, continuedAt: [] }
  writeFileSync(file(), JSON.stringify({ version: 1, sessions: [], runs: [record] }))
  const { scheduleStore } = await import('../../src/main/schedules/store')
  const { removeScheduleWorktree } = await import('../../src/main/schedules/app')
  const { sharedLiveSessions } = await import('../../src/main/agent/app-registry')
  const { id } = scheduleStore().create({ name: 'audit', projectId: PROJECT, vendor: 'claude', model: 'claude-opus-5-5', modelAlias: null, prompt: 'Audit the demo.', rule: { freq: 'DAILY', interval: 1, byHour: [7], byMinute: 40, start: '2026-11-01T07:40', timeZone: 'Europe/Berlin' }, limits: 'global' }, { kind: 'form' })
  const run = '47800000-0000-4000-8000-000000000003'
  scheduleStore().putRun(id, { id: run, plannedAt: 1, kind: 'scheduled', startedAt: 1, endedAt: 2, outcome: { kind: 'interrupted' }, sessionId: SESSION, nodeId, worktree, branch: null, pr: null })
  try {
    await expect(removeScheduleWorktree(id, run)).rejects.toThrow('A message you wrote still waits for the Session of this run')
    expect(scheduleStore().history(id)).toMatchObject([{ worktree }])
    layoutStore().apply(PROJECT, { op: 'remove', id: nodeId })
    await removeScheduleWorktree(id, run)
    expect(scheduleStore().history(id)).toMatchObject([{ worktree: null }])
  } finally {
    await sharedLiveSessions().settled()
    sharedLiveSessions().stop()
  }
})
