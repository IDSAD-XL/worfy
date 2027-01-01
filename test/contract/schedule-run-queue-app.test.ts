// What a person wrote in the Session of a scheduled run before a restart, in the wiring of the app (worfy-polish ticket 478):
// the start of the Schedules puts it back at the Node of a run that no line goes on with, and the app's Node Sessions let the
// file go once the Session has it. The app's own registry, Node Sessions, Layout and record of live Sessions over a data
// folder of the test, with the fake agent. The rules themselves are in schedule-run-handover.test.ts.
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PAUSE_FILE } from '../../src/main/projects/pause'
import { DEFAULT_ACTION_TEMPLATES } from '../../src/shared/projects/action-templates'
import type { ScheduledRun } from '../../src/shared/schedules/schedule'
import { removeTestTree, saveLayoutNow } from '../remove'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => process.cwd(), getVersion: () => '0.0.0', getPath: () => '/nowhere', on: () => undefined, removeListener: () => undefined },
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
/** What the app of these modules still has to write: the Layout, and the journal of its Sessions' states, which is written after they close. */
async function written(): Promise<void> {
  await saveLayoutNow()
  await (await import('../../src/main/agent/app-registry')).sessionStatesWritten()
}
afterEach(async () => {
  await written()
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

// worfy-polish ticket 480: a run a restart cut off waits its turn, and a person opens its Node by hand and writes there; worfy
// goes before that turn comes. The file then has two records of one Node, and the start after makes a mark of each.
// Which of the two gets to its record first depends on what waits in the scheduler and on what continuity.ts checks; the person
// may press Continue between them.
it.each([
  ['the scheduler gets to its record first', 'run'],
  ['continuity.ts gets to its record first', 'session'],
  ['the run went on after the Session was opened, so its message is the younger one', 'younger run'],
  ['the person presses Continue between the two', 'continue between'],
  ['the person presses Continue between the two, the Project is paused', 'continue between, paused'],
] as const)('a message to the run and one to the Session a person opened on its Node both wait there after the next start, together the older one first, and both leave the file (%s)', async (_case, how) => {
  const { layoutStore } = await import('../../src/main/layout/store')
  const { nodes: made } = layoutStore().apply(PROJECT, { op: 'create', node: { kind: 'session', x: 0, y: 0, w: 400, h: 300, data: { origin: 'worfy', vendor: 'claude', sessionId: SESSION } } }).layout
  const nodeId = made[0]!.id
  const record = { nodeId, kind: 'session-node', vendor: 'claude', vendorSessionId: SESSION, state: 'busy', queue: { items: [{ text: 'to the run', files: [], images: [] }], held: false }, runId: null, lastEventAt: 1, continuedAt: [] }
  writeFileSync(file(), JSON.stringify({ version: 1, sessions: [], runs: [record] }))
  type Left = { sessions: (typeof record)[]; runs?: (typeof record)[] }
  const left = (): Left => JSON.parse(readFileSync(file(), 'utf8')) as Left
  const app = async () => {
    const { sharedNodeSessions } = await import('../../src/main/agent/app-node-sessions')
    const { sharedRegistry, sharedLiveSessions } = await import('../../src/main/agent/app-registry')
    const nodes = sharedNodeSessions()
    return {
      nodes,
      session: () => sharedRegistry().get(nodes.list(PROJECT)[0]!.sessionId!),
      // As a quit: the file stands before the Sessions close.
      quit: async () => {
        await sharedLiveSessions().settled()
        sharedLiveSessions().stop()
        sharedRegistry().closeAll()
        await written()
      },
    }
  }

  const before = await app()
  try {
    await before.nodes.start(PROJECT, nodeId)
    before.session().adoptQueue({ items: [{ id: 'q1', text: 'to the Session', attachments: [] }], paused: true })
    await vi.waitFor(() => expect(left()).toMatchObject({ sessions: [{ nodeId }], runs: [{ nodeId }] }), { timeout: ms(5_000) })
  } finally {
    await before.quit()
  }
  // worfy was closed for more than an hour, or the pause keeps what is younger.
  const paused = how === 'continue between, paused'
  const between = paused || how === 'continue between'
  if (paused) writeFileSync(join(scratch, 'data', PROJECT, PAUSE_FILE), '')
  const kept = left()
  const at = (records: (typeof record)[], lastEventAt: number) => records.map((each) => ({ ...each, lastEventAt }))
  writeFileSync(file(), JSON.stringify({ ...kept, sessions: at(kept.sessions, paused ? Date.now() : 2), runs: at(kept.runs ?? [], how === 'younger run' ? 3 : 1) }))
  vi.resetModules()

  const after = await app()
  const { startSchedules } = await import('../../src/main/schedules/app')
  const { continueAfterRestart } = await import('../../src/main/agent/app-orchestrators')
  if (how === 'session') await continueAfterRestart()
  const stop = startSchedules({ on: () => undefined })
  try {
    if (between) await after.nodes.start(PROJECT, nodeId)
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    if (how !== 'session') await continueAfterRestart()
    expect(warned.mock.calls.flat().some((line) => String(line).endsWith('was not continued: the Project is paused'))).toBe(paused)
    warned.mockRestore()
    if (!between) {
      expect(after.nodes.list(PROJECT)).toMatchObject([{ nodeId, state: 'closed', restart: {} }])
      await after.nodes.start(PROJECT, nodeId)
    }
    const items = [{ text: 'to the run' }, { text: 'to the Session' }]
    // The one that comes to a Session that has the other already stands in front of it, as any queue given back does.
    if (how === 'younger run' || between) items.reverse()
    expect(after.session().queued()).toMatchObject({ items, paused: true })
    expect(after.session().queued().items).toHaveLength(2)
    // One record holds both by now, the live Session's own.
    await vi.waitFor(() => expect(left()).toMatchObject({ sessions: [{ queue: { items } }] }), { timeout: ms(5_000) })
    expect(left()).not.toHaveProperty('runs')
    expect(left().sessions).toHaveLength(1)
  } finally {
    stop()
    await after.quit()
  }
})

// worfy-polish ticket 480: the checks and the continuation by the Project and the Vendor of the run (restartRun).
// A mode keeps nobody out on Windows, nor root anywhere.
const QUIT = '; not when worfy quits while another program holds live-sessions.json: it stays cut off (worfy-polish ticket 521)'
const REFUSED = process.platform === 'win32' || process.getuid?.() === 0 ? [] : ['; another program holds live-sessions.json as worfy starts, for less than some seconds (worfy-polish ticket 521)', QUIT]
it.each(['', ...REFUSED])('a run cut off by the restart is continued on its own Node, in its Project and on its Vendor, its Schedule having others by now%s', async (held) => {
  const OTHER = 'other-00000480'
  const repo = join(scratch, 'repo')
  const other = join(scratch, 'other')
  mkdirSync(other)
  mkdirSync(join(scratch, 'data', OTHER))
  writeFileSync(join(scratch, 'data', 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'repo', path: repo }, { id: OTHER, name: 'other', path: other }], activeId: OTHER }))
  writeFileSync(join(scratch, 'data', OTHER, 'settings.json'), JSON.stringify({ actionTemplates: DEFAULT_ACTION_TEMPLATES }))
  const git = (...args: string[]): void => void execFileSync('git', ['-c', 'user.name=user', '-c', 'user.email=user@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, stdio: 'ignore' })
  const worktree = join(repo, '.claude', 'worktrees', 'schedule-audit-20261204-0740')
  git('init', '-q')
  git('commit', '-q', '--allow-empty', '-m', 'first')
  git('worktree', 'add', '-q', '-b', 'schedule/audit/2026-12-04-0740', worktree)
  const { layoutStore } = await import('../../src/main/layout/store')
  const { nodes: made } = layoutStore().apply(PROJECT, { op: 'create', node: { kind: 'session', x: 0, y: 0, w: 400, h: 300, data: { origin: 'worfy', vendor: 'claude', sessionId: SESSION } } }).layout
  const nodeId = made[0]!.id
  const { sharedNodeSessions } = await import('../../src/main/agent/app-node-sessions')
  const { sharedLiveSessions } = await import('../../src/main/agent/app-registry')
  const { scheduleStore } = await import('../../src/main/schedules/store')
  const { startSchedules } = await import('../../src/main/schedules/app')
  const { id } = scheduleStore().create({ name: 'audit', projectId: OTHER, vendor: 'codex', model: 'gpt-5.5-codex', modelAlias: null, prompt: 'Audit the demo.', rule: { freq: 'DAILY', interval: 1, byHour: [7], byMinute: 40, start: '2026-11-01T07:40', timeZone: 'Europe/Berlin' }, limits: 'global' }, { kind: 'form' })
  const now = Date.now()
  scheduleStore().putRun(id, { id: '48000000-0000-4000-8000-000000000001', plannedAt: now, kind: 'scheduled', startedAt: now, endedAt: null, outcome: null, projectId: PROJECT, vendor: 'claude', sessionId: SESSION, nodeId, worktree, branch: 'schedule/audit/2026-12-04-0740', base: 'abc123', pr: null, lastEventAt: now })
  const resumed = vi.spyOn(sharedNodeSessions(), 'resumeScheduled').mockImplementation(() => {
    throw new Error('seen enough')
  })
  if (held !== '') {
    writeFileSync(file(), JSON.stringify({ version: 1, sessions: [] }))
    chmodSync(file(), 0o000)
    // Read and refused before the wait: the first question waits 0.15 seconds by itself.
    expect(sharedLiveSessions().notRead(PROJECT)).toBe(true)
    setTimeout(() => chmodSync(file(), 0o600), 500)
  }
  const waited = vi.spyOn(sharedLiveSessions(), 'readSoon')
  const stop = startSchedules({ on: () => undefined })
  try {
    if (held === QUIT) {
      await vi.waitFor(() => expect(waited).toHaveBeenCalled(), { timeout: ms(10_000) })
      chmodSync(file(), 0o600)
      sharedLiveSessions().stop()
      expect(await waited.mock.results[0]!.value).toBe('quit')
      // Long enough for the checks and the start of the Session, had they begun.
      await new Promise((done) => setTimeout(done, 1_500))
      expect(resumed).not.toHaveBeenCalled()
      expect(scheduleStore().history(id)[0]?.outcome).toBeNull()
      return
    }
    await vi.waitFor(() => expect(scheduleStore().history(id)[0]?.outcome).toEqual({ kind: 'interrupted' }), { timeout: ms(10_000) })
    expect(resumed.mock.calls.map(([projectId, start]) => ({ projectId, vendor: start.vendor, nodeId: start.nodeId, cwd: start.cwd }))).toEqual([{ projectId: PROJECT, vendor: 'claude', nodeId, cwd: worktree }])
  } finally {
    stop()
    await sharedLiveSessions().settled()
    sharedLiveSessions().stop()
  }
})

// The system refuses the read: a mode keeps nobody out on Windows, nor root anywhere.
it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('while live-sessions.json cannot be read, the worktree of a run stays at the start and from Remove worktree, a run cut off is not continued, and another Project gets its message (worfy-polish ticket 521)', async () => {
  const OTHER = 'other-00000521'
  const repo = join(scratch, 'repo')
  const git = (...args: string[]): string => execFileSync('git', ['-c', 'user.name=user', '-c', 'user.email=user@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  git('init', '-q')
  git('commit', '-q', '--allow-empty', '-m', 'first')
  const base = git('rev-parse', 'HEAD')
  mkdirSync(join(scratch, 'other'))
  mkdirSync(join(scratch, 'data', OTHER))
  writeFileSync(join(scratch, 'data', 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'repo', path: repo }, { id: OTHER, name: 'other', path: join(scratch, 'other') }], activeId: PROJECT }))
  const { layoutStore } = await import('../../src/main/layout/store')
  const node = (projectId: string, x = 0): string =>
    layoutStore().apply(projectId, { op: 'create', node: { kind: 'session', x, y: 0, w: 400, h: 300, data: { origin: 'worfy', vendor: 'claude' } } }).layout.nodes.at(-1)!.id
  const [over, cut, others] = [node(PROJECT), node(PROJECT, 900), node(OTHER)]
  const record = (nodeId: string) => ({ nodeId, kind: 'session-node', vendor: 'claude', vendorSessionId: SESSION, state: 'busy', queue: { items: [{ text: 'and the docs', files: [], images: [] }], held: false }, runId: null, lastEventAt: 1, continuedAt: [] })
  writeFileSync(join(scratch, 'data', OTHER, 'live-sessions.json'), JSON.stringify({ version: 1, sessions: [], runs: [record(others)] }))
  writeFileSync(file(), JSON.stringify({ version: 1, sessions: [], runs: [record(over)] }))
  chmodSync(file(), 0o000)

  const { sharedNodeSessions } = await import('../../src/main/agent/app-node-sessions')
  const { sharedLiveSessions } = await import('../../src/main/agent/app-registry')
  const { scheduleStore } = await import('../../src/main/schedules/store')
  const { removeScheduleWorktree, startSchedules } = await import('../../src/main/schedules/app')
  const now = Date.now()
  /** A Schedule with one run in a clean worktree of its own, cut off by the restart. */
  const cutOff = (name: string, nodeId: string, closing?: ScheduledRun['closing']) => {
    const worktree = join(repo, '.claude', 'worktrees', `schedule-${name}-20261204-0740`)
    const branch = `schedule/${name}/2026-12-04-0740`
    git('worktree', 'add', '-q', '-b', branch, worktree)
    const { id } = scheduleStore().create({ name, projectId: PROJECT, vendor: 'claude', model: 'claude-opus-5-5', modelAlias: null, prompt: 'Audit the demo.', rule: { freq: 'DAILY', interval: 1, byHour: [7], byMinute: 40, start: '2026-11-01T07:40', timeZone: 'Europe/Berlin' }, limits: 'global' }, { kind: 'form' })
    const run = { id: randomUUID(), plannedAt: now, kind: 'scheduled', startedAt: now, endedAt: null, outcome: null, projectId: PROJECT, vendor: 'claude', sessionId: SESSION, nodeId, worktree, branch, base, pr: null, lastEventAt: now, ...(closing === undefined ? {} : { closing }) } as const
    scheduleStore().putRun(id, run)
    return { id, run: run.id, worktree, line: () => scheduleStore().history(id)[0] }
  }
  const timedOut = cutOff('over', over, { at: now, outcome: { kind: 'timed-out' } })
  const underWay = cutOff('cut', cut)
  const resumed = vi.spyOn(sharedNodeSessions(), 'resumeScheduled')
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const stop = startSchedules({ on: () => undefined })
  try {
    expect(sharedNodeSessions().list(OTHER)).toMatchObject([{ nodeId: others, restart: {} }])
    await vi.waitFor(() => expect([timedOut.line()?.outcome, underWay.line()?.outcome]).toEqual([{ kind: 'timed-out' }, { kind: 'interrupted' }]), { timeout: ms(20_000) })
    expect(resumed).not.toHaveBeenCalled()
    for (const each of [timedOut, underWay]) {
      expect(each.line()?.worktree).toBe(each.worktree)
      expect(existsSync(each.worktree)).toBe(true)
      await expect(removeScheduleWorktree(each.id, each.run)).rejects.toThrow(`worfy cannot read now whether a message you wrote waits for the Session of this run: the system refuses it the file ${file()}`)
    }
    chmodSync(file(), 0o600)
    await vi.waitFor(() => expect(sharedLiveSessions().notRead(PROJECT)).toBe(false), { timeout: ms(10_000) })
    await expect(removeScheduleWorktree(timedOut.id, timedOut.run)).rejects.toThrow('its Node has no Continue yet: restart worfy')
    expect(existsSync(timedOut.worktree)).toBe(true)
    // Once its Node has it, as after the next start.
    sharedNodeSessions().interrupted(PROJECT, over, { at: now, reason: 'x', sessionId: SESSION, run: true, delivery: { text: null, queue: { items: [], paused: true, lostImages: 0 }, before: [], after: [] } })
    await expect(removeScheduleWorktree(timedOut.id, timedOut.run)).rejects.toThrow('open it with Continue on its Node first')
    await expect(removeScheduleWorktree(timedOut.id, timedOut.run)).rejects.not.toThrow('restart worfy')
    // No message waits for the other one: its worktree goes.
    await removeScheduleWorktree(underWay.id, underWay.run)
    expect(existsSync(underWay.worktree)).toBe(false)
  } finally {
    stop()
    warned.mockRestore()
    await sharedLiveSessions().settled()
    sharedLiveSessions().stop()
  }
}, ms(40_000))

it.each(['runs', 'sessions', 'paused', 'no message'] as const)('keeps the worktree of its run from Remove worktree while it waits (%s: a run, a person`s Session of one, one its paused Project holds, one cut off with an empty queue); one of a Node that was removed keeps nothing', async (kept) => {
  const repo = join(scratch, 'repo')
  execFileSync('git', ['init', '-q'], { cwd: repo, stdio: 'ignore' })
  const worktree = join(repo, '.claude', 'worktrees', 'schedule-audit-20261204-0740')
  mkdirSync(worktree, { recursive: true })
  const { layoutStore } = await import('../../src/main/layout/store')
  const { nodes: made } = layoutStore().apply(PROJECT, { op: 'create', node: { kind: 'session', x: 0, y: 0, w: 400, h: 300, data: { origin: 'worfy', vendor: 'claude' } } }).layout
  const nodeId = made[0]!.id
  const record = { nodeId, kind: 'session-node', vendor: 'claude', vendorSessionId: SESSION, state: 'busy', queue: { items: kept === 'no message' ? [] : [{ text: 'and the docs', files: [], images: [] }], held: false }, runId: null, lastEventAt: 1, continuedAt: [] }
  writeFileSync(file(), JSON.stringify({ version: 1, sessions: kept === 'runs' ? [] : [record], ...(kept === 'runs' ? { runs: [record] } : {}) }))
  const { scheduleStore } = await import('../../src/main/schedules/store')
  const { removeScheduleWorktree } = await import('../../src/main/schedules/app')
  const { sharedLiveSessions } = await import('../../src/main/agent/app-registry')
  // As continuity.ts leaves the record of a Session it holds for the pause of its Project.
  if (kept === 'paused') sharedLiveSessions().hold(PROJECT, sharedLiveSessions().before(PROJECT)[0]!)
  const { id } = scheduleStore().create({ name: 'audit', projectId: PROJECT, vendor: 'claude', model: 'claude-opus-5-5', modelAlias: null, prompt: 'Audit the demo.', rule: { freq: 'DAILY', interval: 1, byHour: [7], byMinute: 40, start: '2026-11-01T07:40', timeZone: 'Europe/Berlin' }, limits: 'global' }, { kind: 'form' })
  const run = '47800000-0000-4000-8000-000000000003'
  scheduleStore().putRun(id, { id: run, plannedAt: 1, kind: 'scheduled', startedAt: 1, endedAt: 2, outcome: { kind: 'interrupted' }, sessionId: SESSION, nodeId, worktree, branch: null, pr: null })
  try {
    if (kept !== 'no message') {
      await expect(removeScheduleWorktree(id, run)).rejects.toThrow('A message you wrote still waits for the Session of this run')
      expect(scheduleStore().history(id)).toMatchObject([{ worktree }])
      layoutStore().apply(PROJECT, { op: 'remove', id: nodeId })
    }
    await removeScheduleWorktree(id, run)
    expect(scheduleStore().history(id)).toMatchObject([{ worktree: null }])
  } finally {
    await sharedLiveSessions().settled()
    sharedLiveSessions().stop()
  }
})
