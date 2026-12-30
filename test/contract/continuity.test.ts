// The continuation of the Sessions a restart of worfy cut off (worfy-continuity ticket 05, src/main/agent/continuity.ts)
// over the real Layout store, Session registry, Node Sessions and record of live Sessions (live-sessions.ts), on the
// fake agent and the fake Codex app-server: a Session Node in a turn when worfy quits gets one continuation message
// after the start and its queue in place, held as it was; one with a `git push` without a result (its own, or a
// Subagent's) is not continued and shows the chip with Continue; a call without a result of an earlier turn does
// not count; a Session a Run owns is left to the Run; a previous process of the Session that still runs is waited
// for; a Codex Session goes on through thread/resume with one message. The transcripts lie in a temporary Claude
// home, which the continuation only reads.
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmdirSync, statSync, writeFileSync } from 'node:fs'
import { mkdir as mkdirAsync, readdir, readFile, rename as renameAsync, rm as rmAsync, writeFile as writeFileAsync } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { claudeTranscript, Continuity, type ContinuityDeps } from '../../src/main/agent/continuity'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { LiveSessions, type LiveSessionsFs } from '../../src/main/agent/live-sessions'
import { NodeSessions } from '../../src/main/agent/node-sessions'
import { clockText } from '../../src/shared/clock-text'
import { Session, SessionRegistry, STATIC_CLAUDE_PARTS } from '../../src/main/agent/session'
import { hasExited } from '../../src/main/agent/session/process'
import { projectDirName } from '../../src/main/claude-home/registry'
import { AutoArchiver } from '../../src/main/layout/archive'
import { LayoutStore } from '../../src/main/layout/store'
import { quitSteps } from '../../src/main/quit-grace'
import type { CodexRuntime } from '../../src/main/vendors/codex/binary'
import { codexSessions } from '../../src/main/vendors/codex/session'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import type { AgentEventEnvelope } from '../../src/shared/agent/events'
import { LIVE_SESSIONS_FILE, LIVE_SESSIONS_VERSION, type LiveSession } from '../../src/shared/agent/live-sessions'
import { makeRunId } from '../../src/shared/autopilot/journal'
import { sessionNodeViewSchema, type SessionNodeView } from '../../src/shared/ipc/sessions'
import { parseTranscriptLines } from '../../src/shared/transcript/parse'
import { parseLiveSessions } from '../live-sessions'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [] },
}))

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const scriptsDir = join(REPO, 'test', 'fixtures', 'agent-scripts')
const PROJECT = 'demo-00000005'
const SDK = 'c0000000-0000-4000-8000-0000000000c5'
const NODE = 'node-cut'
const MINUTE = 60_000
const UNTIL = { timeout: ms(5000), interval: 20 }

let scratch: string
let repo: string
let dataDir: string
let claudeHome: string
const registries: SessionRegistry[] = []
const children: ChildProcess[] = []

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-continuity-')))
  repo = join(scratch, 'repo')
  dataDir = join(scratch, 'data', PROJECT)
  claudeHome = join(scratch, 'claude-home')
  mkdirSync(repo, { recursive: true })
  mkdirSync(dataDir, { recursive: true })
  mkdirSync(join(claudeHome, 'projects', projectDirName(repo)), { recursive: true })
  // The user's model and effort come from <Claude home>/settings.json: the test's own home, never ~/.claude.
  vi.stubEnv('WORFY_CLAUDE_HOME', claudeHome)
})

afterEach(async () => {
  await closeApps()
  for (const child of children.splice(0)) {
    if (child.pid === undefined || hasExited(child)) continue
    const exited = new Promise<void>((done) => child.once('exit', () => done()))
    child.kill('SIGKILL')
    await exited
  }
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  removeTestTree(scratch)
})

// ── the transcripts Claude Code would have written ──────────────────────────────────────────────

const transcriptFile = (sessionId: string): string => join(claudeHome, 'projects', projectDirName(repo), `${sessionId}.jsonl`)
const stamp = (minutesAgo: number): string => new Date(Date.now() - minutesAgo * MINUTE).toISOString()
const record = (extra: Record<string, unknown>, minutesAgo: number, sidechain = false): string =>
  JSON.stringify({ isSidechain: sidechain, timestamp: stamp(minutesAgo), cwd: repo, sessionId: SDK, entrypoint: 'sdk-ts', ...extra })
const said = (text: string, minutesAgo: number): string => record({ type: 'user', message: { role: 'user', content: text } }, minutesAgo)
const call = (id: string, name: string, input: unknown, minutesAgo: number, sidechain = false): string =>
  record({ type: 'assistant', message: { id: `m-${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } }, minutesAgo, sidechain)
const answered = (id: string, minutesAgo: number, sidechain = false): string =>
  record({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } }, minutesAgo, sidechain)

function writeTranscript(lines: readonly string[], subagents: Record<string, readonly string[]> = {}): void {
  writeFileSync(transcriptFile(SDK), `${lines.join('\n')}\n`)
  for (const [agentId, agentLines] of Object.entries(subagents)) {
    const dir = join(dirname(transcriptFile(SDK)), SDK, 'subagents')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, `agent-${agentId}.jsonl`), `${agentLines.join('\n')}\n`)
  }
}

/** Every file under the Claude home with its size and modification time. */
function snapshot(): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else out[relative(claudeHome, path)] = `${statSync(path).size}:${statSync(path).mtimeMs}`
    }
  }
  walk(claudeHome)
  return out
}

// ── one run of the app ──────────────────────────────────────────────────────────────────────────

const RECORD: LiveSession = {
  nodeId: NODE,
  kind: 'session-node',
  vendor: 'claude',
  vendorSessionId: SDK,
  state: 'busy',
  queue: { items: [], held: false },
  runId: null,
  lastEventAt: Date.now() - 2 * MINUTE,
  continuedAt: [],
}

function writeRecords(records: readonly LiveSession[]): void {
  writeFileSync(join(dataDir, LIVE_SESSIONS_FILE), JSON.stringify({ version: LIVE_SESSIONS_VERSION, sessions: records }))
}

function savedNode(data: Record<string, unknown> = { origin: 'worfy', vendor: 'claude', sessionId: SDK }): void {
  writeFileSync(join(dataDir, 'layout.json'), JSON.stringify({ nodes: [{ id: NODE, kind: 'session', x: 0, y: 0, w: 340, h: 220, data }] }))
}

const textOf = async (path: string): Promise<string | null> => readFile(path, 'utf8').catch(() => null)

/** The runs of the app the test started: the Layout store and the record of live Sessions of each. */
const apps: { layout: LayoutStore; live: LiveSessions }[] = []

/**
 * Ends every run of the app the test started before its folder is removed: the Sessions closed, the record of live
 * Sessions stopped and its writes under way ended, the Layout written. A write of the record runs off the main thread
 * (fs.promises); under load the one a Session's last event started was still under way when the folder was removed,
 * and its temporary file, created in the middle of the removal, failed it with ENOTEMPTY.
 */
async function closeApps(): Promise<void> {
  for (const registry of registries.splice(0)) registry.closeAll()
  for (const { layout, live } of apps.splice(0)) {
    live.stop()
    await live.settled()
    layout.flushAll()
  }
}

/** A Layout store, a registry on the fake agent playing `script`, the Node Sessions and the record of live Sessions. */
function app(script: string, history: { sessionId: string; cwd: string }[] = [], fs?: LiveSessionsFs) {
  const layout = new LayoutStore((projectId) => join(scratch, 'data', projectId), { delayMs: 0 })
  const registry = new SessionRegistry(fakeQueryFactory({ scriptsDir, script }))
  registries.push(registry)
  const requests: { resume: string | undefined }[] = []
  const original = registry.start.bind(registry)
  registry.start = ((...args: Parameters<SessionRegistry['start']>) => {
    requests.push({ resume: args[1] })
    return original(...args)
  }) as SessionRegistry['start']
  const live = new LiveSessions({
    observe: (sink) => registry.observe(sink),
    observeInput: (listener) => registry.observeInput(listener),
    session: (sessionId) => {
      try {
        return registry.get(sessionId)
      } catch {
        return null
      }
    },
    // This test's folder, not the next test's: a watcher a failed test left running writes nowhere else.
    dirOf: ((dir: string) => () => dir)(dataDir),
    fs,
  })
  apps.push({ layout, live })
  const broadcast: AgentEventEnvelope[] = []
  const sessions = new NodeSessions({
    layout,
    projectPath: () => repo,
    registry,
    settings: { read: () => undefined, write: () => undefined, remove: () => undefined },
    claude: () => Promise.resolve({ live: [], history }),
    isDirectory: () => Promise.resolve(true),
    broadcast: (sessionId, event) => broadcast.push({ sessionId, event }),
    publish: (view) => live.node(view),
    restartSettled: (projectId, nodeId, rest) => (rest ? live.keep(projectId, nodeId, true) : live.release(projectId, nodeId)),
  })
  return { layout, registry, requests, live, broadcast, sessions }
}

type App = ReturnType<typeof app>

/** The continuation over one run of the app; `deps` replace its parts. */
function continuity(h: App, deps: Partial<ContinuityDeps> = {}): Continuity {
  return new Continuity({
    projects: () => [{ id: PROJECT, root: repo, dataDir }],
    before: (project) => h.live.before(project.id),
    decided: (projectId, nodeId) => h.live.decided(projectId, nodeId),
    keep: (projectId, nodeId, turnTold) => h.live.keep(projectId, nodeId, turnTold),
    worked: (_projectId, nodeId) => h.live.worked(nodeId),
    hold: (projectId, record) => h.live.hold(projectId, record),
    release: (projectId, nodeId) => h.live.release(projectId, nodeId),
    transcript: (_project, found) =>
      claudeTranscript(async () => ((await textOf(transcriptFile(found.vendorSessionId ?? ''))) === null ? null : transcriptFile(found.vendorSessionId ?? '')), {
        lines: async (path) => (await readFile(path, 'utf8')).split('\n').filter((line) => line !== ''),
        names: async (dir) => readdir(dir).catch(() => []),
        parse: (lines) => parseTranscriptLines(lines),
      }),
    previous: () => Promise.resolve(null),
    exited: () => Promise.resolve(true),
    kill: () => undefined,
    orchestrator: () => Promise.reject(new Error('no Orchestrator in this test')),
    node: (projectId, nodeId, sessionId) => h.sessions.started(projectId, nodeId, sessionId),
    keptSession: (projectId, nodeId) => h.sessions.keptSessionOf(projectId, nodeId),
    interrupted: (projectId, nodeId, mark) => h.sessions.interrupted(projectId, nodeId, mark),
    noteContinued: (nodeId, at) => h.live.noteContinued(nodeId, at),
    notContinued: (nodeId, at) => h.live.notContinued(nodeId, at),
    updatedAt: () => Promise.resolve(null),
    now: () => Date.now(),
    clock: clockText,
    log: () => undefined,
    ...deps,
  })
}

const prompts = (h: App): string[] => h.broadcast.flatMap(({ event }) => (event.type === 'prompt' ? [event.text] : []))
const notices = (h: App): string[] => h.broadcast.flatMap(({ event }) => (event.type === 'notice' && event.kind === 'notification' ? [event.text] : []))
/** The words of the time each notice carries as a number, for a window in another time zone (worfy-polish ticket 603); null without one. */
const noticeTimes = (h: App): (string | null)[] => h.broadcast.flatMap(({ event }) => (event.type === 'notice' && event.kind === 'notification' ? [event.time === undefined ? null : clockText(event.time.at, event.time.at)] : []))
const viewOf = (h: App, nodeId: string = NODE): SessionNodeView | undefined => h.sessions.list(PROJECT).find((view) => view.nodeId === nodeId)

describe('a Session Node cut off in a turn', () => {
  it('quit in a turn with a message queued: after the start one continuation message goes, the queue waits behind it, and the record counts the continuation', async () => {
    // The first run: a Session Node in a turn, a message queued behind it; then worfy quits as quit-grace.ts does.
    const first = app('interrupt')
    const created = first.sessions.create(PROJECT)
    const session = first.registry.get(created.sessionId)
    session.send('build the feature')
    // The agent named its session (system/init), and its turn runs.
    await vi.waitFor(() => expect(viewOf(first, created.nodeId)).toMatchObject({ state: 'busy', sdkSessionId: expect.any(String) }), UNTIL)
    session.send('and then the docs')
    const sdk = viewOf(first, created.nodeId)?.sdkSessionId ?? ''
    await vi.waitFor(async () => {
      const text = await textOf(join(dataDir, LIVE_SESSIONS_FILE))
      expect(JSON.parse(text ?? '{}')).toMatchObject({ sessions: [{ nodeId: created.nodeId, state: 'busy', vendorSessionId: sdk, queue: { items: [{ text: 'and then the docs' }], held: false } }] })
    }, UNTIL)
    first.live.stop()
    await first.live.settled()
    first.layout.flushAll()
    first.registry.closeAll()
    // What Claude Code wrote of that turn: the person's message and a call that has its result.
    writeFileSync(
      transcriptFile(sdk),
      `${[said('build the feature', 2).replaceAll(SDK, sdk), call('t-ls', 'Bash', { command: 'ls src' }, 2).replaceAll(SDK, sdk), answered('t-ls', 1).replaceAll(SDK, sdk)].join('\n')}\n`,
    )
    const before = snapshot()

    const next = app('interrupt', [{ sessionId: sdk, cwd: repo }])
    const outcomes = await continuity(next).run()
    expect(outcomes).toMatchObject([{ nodeId: created.nodeId, outcome: 'continued', reason: null }])
    expect(next.requests).toEqual([{ resume: sdk }])
    await vi.waitFor(() => expect(prompts(next)).toHaveLength(1), UNTIL)
    const [text] = prompts(next)
    expect(text).toMatch(/^worfy restarted at \d{2}:\d{2} \(it quit or crashed\), which cut off your previous turn/u)
    expect(text).toContain('check what it already did')
    expect(text).not.toContain('build the feature')
    expect(notices(next)).toEqual([expect.stringMatching(/^worfy: restarted at \d{2}:\d{2}, sent "continue"$/u)])
    expect(noticeTimes(next)).toEqual([/ at (\d{2}:\d{2}),/u.exec(notices(next)[0]!)![1]])
    // The queue is back in its place: behind the continuation, not held, its message not sent yet.
    const live = next.registry.get(viewOf(next, created.nodeId)?.sessionId ?? '')
    expect(live.queued()).toMatchObject({ items: [{ text: 'and then the docs' }], paused: false })
    // The record counts the continuation against the cap of the hour.
    await vi.waitFor(async () => expect(JSON.parse((await textOf(join(dataDir, LIVE_SESSIONS_FILE))) ?? '{}').sessions?.[0]?.continuedAt).toHaveLength(1), UNTIL)
    // The Claude home was only read.
    expect(snapshot()).toEqual(before)
  })

  it('a held queue comes back held, and the earlier continuations of the hour are kept in the record', async () => {
    savedNode()
    const earlier = Date.now() - 20 * MINUTE
    writeRecords([{ ...RECORD, queue: { items: [{ text: 'after that, the tests', files: [], images: [] }], held: true }, continuedAt: [earlier] }])
    writeTranscript([said('go on', 3)])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    expect(await continuity(h).run()).toMatchObject([{ outcome: 'continued', reason: null }])
    await vi.waitFor(() => expect(prompts(h)).toHaveLength(1), UNTIL)
    expect(h.registry.get(viewOf(h)?.sessionId ?? '').queued()).toMatchObject({ items: [{ text: 'after that, the tests' }], paused: true })
    await vi.waitFor(async () => {
      const continued: number[] = JSON.parse((await textOf(join(dataDir, LIVE_SESSIONS_FILE))) ?? '{}').sessions?.[0]?.continuedAt ?? []
      expect(continued).toHaveLength(2)
      expect(continued[0]).toBe(earlier)
    }, UNTIL)
  })

  it('a queued message of an image alone is not sent: the agent gets no empty message, the person is told of the image', async () => {
    const image = { text: '', files: [], images: ['shot.png'] }
    const lost = 'worfy: 1 image of the queue did not survive the restart'
    savedNode()
    writeTranscript([said('go on', 3)])
    writeRecords([{ ...RECORD, state: 'idle', queue: { items: [image], held: false } }])
    const alone = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    expect(await continuity(alone).run()).toMatchObject([{ outcome: 'continued', reason: null }])
    expect(notices(alone)).toEqual([expect.stringMatching(/; the queue is back$/u), lost])
    await alone.live.settled()
    // Told once: a next start has nothing left of it.
    expect(JSON.parse((await textOf(join(dataDir, LIVE_SESSIONS_FILE))) ?? '{}')).toMatchObject({ sessions: [] })

    writeRecords([{ ...RECORD, state: 'idle', queue: { items: [image, { text: 'and the docs', files: [], images: [] }], held: false } }])
    const next = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    await continuity(next).run()
    await vi.waitFor(() => expect(prompts(next)).toEqual(['and the docs']), UNTIL)
    expect(notices(next)).toContain(lost)
    expect(prompts(alone)).toEqual([])
  })

  it('a queued message of a file alone is sent: only one with neither text nor file is left out (worfy-polish ticket 332)', async () => {
    const plan = join(repo, 'plan.md')
    writeFileSync(plan, 'the plan')
    savedNode()
    writeRecords([{ ...RECORD, state: 'idle', queue: { items: [{ text: '', files: [plan], images: [] }], held: true } }])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    expect(await continuity(h).run()).toMatchObject([{ outcome: 'continued', reason: null }])
    expect(h.registry.get(viewOf(h)?.sessionId ?? '').queued().items).toMatchObject([{ text: expect.stringContaining('plan.md') }])
  })

  it('a call without a result of an earlier turn does not count: only the turn the restart cut off is checked', async () => {
    savedNode()
    writeRecords([RECORD])
    writeTranscript([said('push it', 30), call('t-old', 'Bash', { command: 'git push origin main' }, 30), said('[Request interrupted by user]', 29), said('now the docs', 3), call('t-new', 'Bash', { command: 'ls docs' }, 2), answered('t-new', 2)])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    expect(await continuity(h).run()).toMatchObject([{ outcome: 'continued', reason: null }])
    await vi.waitFor(() => expect(prompts(h)).toHaveLength(1), UNTIL)
  })
})

describe('worfy goes down again before the agent began the turn of the continuation (audit-2026-12-21 ticket 14)', () => {
  for (const kind of ['session-node', 'orchestrator'] as const) {
    for (const end of ['quits', 'crashes'] as const) {
      it(`${kind}, worfy ${end}: the next start continues it again, and the cap of the hour ends that`, async () => {
        savedNode()
        writeRecords([{ ...RECORD, kind }])
        writeTranscript([said('go on', 3)])
        const start = () => {
          const h = app('silent-before-init', [{ sessionId: SDK, cwd: repo }])
          const orchestrator: ContinuityDeps['orchestrator'] = async () => {
            const session = h.registry.start(repo, SDK, (sessionId, event) => h.broadcast.push({ sessionId, event }))
            h.live.orchestrator({ projectId: PROJECT, nodeId: NODE, sessionId: session.id, state: 'starting', error: null, vendor: 'claude', model: null, costUsd: 0, statusBlock: null, version: 1 })
            return session
          }
          return { h, made: continuity(h, { orchestrator }) }
        }
        for (const times of [1, 2]) {
          const { h, made } = start()
          expect(await made.run()).toMatchObject([{ kind, outcome: 'continued', reason: null }])
          expect(prompts(h)).toEqual([expect.stringMatching(/^worfy restarted at/u)])
          await vi.waitFor(async () => {
            const [found] = JSON.parse((await textOf(join(dataDir, LIVE_SESSIONS_FILE))) ?? '{}').sessions as LiveSession[]
            expect(found).toMatchObject({ kind, state: 'busy', queue: { items: [], held: false } })
            expect(found?.continuedAt).toHaveLength(times)
          }, UNTIL)
          const steps = quitSteps(() => ({ registry: h.registry, live: h.live, haltTurnMs: 0 }))
          if (end === 'quits') {
            steps.depart()
            await steps.halt()
          } else {
            // The file stays as the crash left it.
            h.live.stop()
            await closeApps()
          }
        }
        const { h, made } = start()
        expect(await made.run()).toMatchObject([{ kind, outcome: 'interrupted', reason: expect.stringMatching(/2 times within the hour/u) }])
        expect(prompts(h)).toEqual([])
        if (kind === 'session-node') expect(viewOf(h)).toMatchObject({ state: 'closed', restart: { reason: expect.stringMatching(/2 times within the hour/u) } })
      })
    }
  }
})

describe('a Session not continued by itself: the chip and Continue', () => {
  it('a git push without a result: no continuation, the chip «Interrupted by restart»; Continue sends the message after the notice «not continued»', async () => {
    savedNode()
    writeRecords([RECORD])
    writeTranscript([said('ship it', 3), call('t-push', 'Bash', { command: 'git push origin main' }, 2)])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    const outcomes = await continuity(h).run()
    expect(outcomes).toMatchObject([{ outcome: 'interrupted', reason: '`git push origin main` may or may not have run' }])
    expect(h.requests).toEqual([])
    expect(viewOf(h)).toMatchObject({ state: 'closed', restart: { reason: '`git push origin main` may or may not have run' } })

    // Continue: Resume, then the same message.
    await h.sessions.start(PROJECT, NODE)
    expect(h.requests).toEqual([{ resume: SDK }])
    expect(viewOf(h)?.restart).toBeUndefined()
    await vi.waitFor(() => expect(prompts(h)).toHaveLength(1), UNTIL)
    expect(prompts(h)[0]).toMatch(/^worfy restarted at/u)
    expect(notices(h)).toEqual(['worfy: not continued: `git push origin main` may or may not have run', expect.stringMatching(/^worfy: restarted at \d{2}:\d{2}, sent "continue"$/u)])
    // Kept with the chip until Continue, its time goes along; the line before it names none.
    expect(noticeTimes(h)).toEqual([null, / at (\d{2}:\d{2}),/u.exec(notices(h)[1]!)![1]])
    // A second start of the running Session sends nothing more.
    await h.sessions.start(PROJECT, NODE)
    expect(prompts(h)).toHaveLength(1)
  })

  it("a Subagent's gh pr merge without a result keeps the Session from going on by itself, and names the Subagent", async () => {
    savedNode()
    writeRecords([RECORD])
    writeTranscript([said('run the wave', 3), call('t-agent', 'Agent', { description: 'ship', subagent_type: 'worfy:implementer' }, 3), answered('t-agent', 3)], {
      a1b2: [call('s-merge', 'Bash', { command: 'gh pr merge 12' }, 1, true)],
    })
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    expect(await continuity(h).run()).toMatchObject([{ outcome: 'interrupted', reason: '`gh pr merge 12` (Subagent a1b2) may or may not have run' }])
    expect(h.requests).toEqual([])
  })

  it('cut off more than an hour before the start: the chip, and nothing starts', async () => {
    savedNode()
    writeRecords([{ ...RECORD, lastEventAt: Date.now() - 61 * MINUTE }])
    writeTranscript([said('go on', 62)])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    expect(await continuity(h).run()).toMatchObject([{ outcome: 'interrupted', reason: 'it was cut off more than an hour before worfy started again' }])
    expect(h.requests).toEqual([])
    expect(viewOf(h)).toMatchObject({ state: 'closed', restart: { reason: 'it was cut off more than an hour before worfy started again' } })
  })

  for (const [name, reason, fail] of [
    ['throws', 'spawn claude ENOENT', () => { throw new Error('spawn claude ENOENT') }],
    ['ends at once', `The Session of ${NODE} did not start`, (session: { close(): void }) => session.close()],
  ] as const) {
    it(`its start ${name} when it is continued: the chip with that reason, the message and the queue kept; Continue gives each once`, async () => {
      savedNode()
      writeRecords([{ ...RECORD, queue: { items: [{ text: 'and then the docs', files: [], images: [] }, { text: 'and the tests', files: [], images: [] }], held: false } }])
      writeTranscript([said('go on', 3)])
      const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
      const start = h.registry.start
      h.registry.start = ((...args: Parameters<SessionRegistry['start']>) => {
        const session = start(...args)
        fail(session)
        return session
      }) as SessionRegistry['start']
      expect(await continuity(h).run()).toEqual([{ projectId: PROJECT, nodeId: NODE, kind: 'session-node', outcome: 'interrupted', reason }])
      expect(viewOf(h)).toMatchObject({ state: 'closed', sdkSessionId: SDK, restart: { reason } })
      expect(prompts(h)).toEqual([])

      // Continue, once the Session starts again.
      h.registry.closeAll()
      h.registry.start = start
      await h.sessions.start(PROJECT, NODE)
      await vi.waitFor(() => expect(prompts(h)).toHaveLength(1), UNTIL)
      expect(prompts(h)[0]).toMatch(/^worfy restarted at/u)
      expect(h.registry.get(viewOf(h)?.sessionId ?? '').queued()).toMatchObject({ items: [{ text: 'and then the docs' }, { text: 'and the tests' }], paused: false })
      expect(notices(h)).toEqual([`worfy: not continued: ${reason}`, expect.stringMatching(/^worfy: restarted at \d{2}:\d{2}, sent "continue"$/u)])
    })
  }

  it('its agent had not named its session yet: the chip; Continue starts a new conversation with the queue held and sends nothing', async () => {
    savedNode({ origin: 'worfy', vendor: 'claude' })
    writeRecords([{ ...RECORD, vendorSessionId: null, queue: { items: [{ text: 'and then the docs', files: [], images: [] }, { text: 'and the tests', files: [], images: [] }], held: false } }])
    const h = app('interrupt')
    const reason = 'its agent had not named its session yet'
    expect(await continuity(h).run()).toMatchObject([{ outcome: 'interrupted', reason }])
    expect(h.requests).toEqual([])
    const view = viewOf(h)
    expect(view).toMatchObject({ state: 'closed', sdkSessionId: null, restart: { reason } })
    // What the windows are sent matches the format of the channel.
    expect(sessionNodeViewSchema.parse(view)).toEqual(view)

    await h.sessions.start(PROJECT, NODE)
    expect(h.requests).toEqual([{ resume: undefined }])
    expect(h.registry.get(viewOf(h)?.sessionId ?? '').queued()).toMatchObject({ items: [{ text: 'and then the docs' }, { text: 'and the tests' }], paused: true })
    expect(notices(h)).toEqual([`worfy: not continued: ${reason}`])
    expect(prompts(h)).toEqual([])
  })

  const QUEUE = { items: [{ text: 'and then the docs', files: [], images: [] }, { text: 'and the tests', files: [], images: [] }], held: false }
  const queueOf = (h: App) => h.registry.get(viewOf(h)?.sessionId ?? '').queued()

  it('the Session started and refused what it was given (it closed meanwhile): the chip; Continue gives the queue alone, held', async () => {
    savedNode()
    writeRecords([{ ...RECORD, queue: QUEUE }])
    writeTranscript([said('go on', 3)])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    const node: ContinuityDeps['node'] = async (projectId, nodeId, sessionId) => {
      const session = await h.sessions.started(projectId, nodeId, sessionId)
      session.close()
      return session
    }
    expect(await continuity(h, { node }).run()).toMatchObject([{ outcome: 'interrupted', reason: expect.stringMatching(/is closed$/u) }])
    expect(viewOf(h)).toMatchObject({ state: 'closed', restart: { reason: expect.stringMatching(/is closed$/u) } })
    await h.sessions.start(PROJECT, NODE)
    expect(queueOf(h)).toMatchObject({ items: [{ text: 'and then the docs' }, { text: 'and the tests' }], paused: true })
    expect(prompts(h)).toEqual([])
  })

  it('Continue whose Session takes the message and refuses the queue: the next start gives the queue, held, and not the message', async () => {
    savedNode()
    writeRecords([{ ...RECORD, queue: QUEUE, lastEventAt: Date.now() - 61 * MINUTE }])
    writeTranscript([said('go on', 62)])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    await continuity(h).run()
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const adopt = vi.spyOn(Session.prototype, 'adoptQueue').mockImplementationOnce(() => {
      h.registry.closeAll()
      throw new Error('it closes')
    })
    await h.sessions.start(PROJECT, NODE)
    expect(prompts(h)).toHaveLength(1)
    expect(viewOf(h)).toMatchObject({ state: 'closed', restart: { reason: 'it closes' } })
    await h.sessions.start(PROJECT, NODE)
    expect(queueOf(h)).toMatchObject({ items: [{ text: 'and then the docs' }, { text: 'and the tests' }], paused: true })
    expect(prompts(h)).toHaveLength(1)
    expect(adopt).toHaveBeenCalledTimes(2)
  })

  it('the Node was started by hand before its record was decided on: its Session gets the queue, held, once, and no message', async () => {
    savedNode()
    writeRecords([{ ...RECORD, queue: QUEUE, lastEventAt: Date.now() - 61 * MINUTE }])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    let mark: Parameters<ContinuityDeps['interrupted']> | null = null
    const made = continuity(h, {
      transcript: async () => {
        await h.sessions.start(PROJECT, NODE)
        return { entries: [], subagents: [] }
      },
      interrupted: (...args) => {
        mark = args
        h.sessions.interrupted(...args)
      },
    })
    expect(await made.run()).toMatchObject([{ outcome: 'interrupted' }])
    expect(queueOf(h)).toMatchObject({ items: [{ text: 'and then the docs' }, { text: 'and the tests' }], paused: true })
    expect(prompts(h)).toEqual([])
    // The same mark again, on the Session that runs and on the Node after its close: nothing comes twice.
    h.sessions.interrupted(...(mark as unknown as Parameters<ContinuityDeps['interrupted']>))
    expect(queueOf(h).items).toHaveLength(2)
    h.registry.closeAll()
    h.sessions.interrupted(...(mark as unknown as Parameters<ContinuityDeps['interrupted']>))
    await h.sessions.start(PROJECT, NODE)
    expect(queueOf(h).items).toEqual([])
  })

  it('the Node was started by hand, and the rules let its Session go on: it is told of the turn cut off, once, its queue behind that', async () => {
    savedNode()
    writeRecords([{ ...RECORD, queue: QUEUE }])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    const transcript = async () => {
      await h.sessions.start(PROJECT, NODE)
      return { entries: [], subagents: [] }
    }
    expect(await continuity(h, { transcript }).run()).toMatchObject([{ outcome: 'continued' }])
    await vi.waitFor(() => expect(prompts(h)).toEqual([expect.stringMatching(/^worfy restarted at/u)]), UNTIL)
    expect(queueOf(h).items).toMatchObject([{ text: 'and then the docs' }, { text: 'and the tests' }])
    expect(h.requests).toHaveLength(1)
  })

  /** The records in the Project's file once its writes are over: the Node, its state, its queue. */
  const onDisk = async (h: App) => {
    await h.live.settled()
    const { sessions } = JSON.parse(readFileSync(join(dataDir, LIVE_SESSIONS_FILE), 'utf8')) as { sessions: LiveSession[] }
    return sessions.map(({ nodeId, state, queue }) => [nodeId, state, queue.items.map(({ text }) => text)])
  }
  const TEXTS = ['and then the docs', 'and the tests']
  /** A run of the app that ends as a crash ends one: the file stays as it is. */
  const crash = async (h: App): Promise<void> => {
    h.live.stop()
    await closeApps()
  }
  const TOO_OLD = Date.now() - 61 * MINUTE
  const HOUR = 'it was cut off more than an hour before worfy started again'
  const WORKED = 'it has worked since, started by hand'
  /** Another Session Node of the Project is told of, idle, and then works: both write the file, or may. */
  const other = (h: App): void => {
    const session = h.registry.start(repo, undefined, () => undefined)
    h.live.node({ projectId: PROJECT, nodeId: 'node-other', vendor: 'claude', sessionId: session.id, sdkSessionId: null, state: 'starting', error: null, cwd: repo, model: null, version: 1 })
    session.send('something else')
  }

  it('the Node was started by hand and the rules refuse its record: its queue is in the file once, and a next start gives it once (worfy-polish ticket 332)', async () => {
    savedNode()
    writeRecords([{ ...RECORD, queue: QUEUE, lastEventAt: TOO_OLD }])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    await h.sessions.start(PROJECT, NODE)
    expect(await continuity(h).run()).toMatchObject([{ outcome: 'interrupted', reason: expect.any(String) }])
    expect(queueOf(h).items).toHaveLength(2)
    expect(await onDisk(h)).toEqual([[NODE, 'idle', TEXTS]])
    await crash(h)

    const next = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    await continuity(next).run()
    await next.sessions.start(PROJECT, NODE)
    expect(queueOf(next).items).toMatchObject([{ text: TEXTS[0] }, { text: TEXTS[1] }])
  })

  it('the Node was started by hand, and there is nothing to give it: its record goes (worfy-polish ticket 332)', async () => {
    savedNode()
    writeRecords([{ ...RECORD, lastEventAt: TOO_OLD }])
    writeTranscript([said('go on', 62)])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    await h.sessions.start(PROJECT, NODE)
    expect(await continuity(h).run()).toMatchObject([{ outcome: 'interrupted', reason: HOUR }])
    expect(notices(h)).toEqual([`worfy: not continued: ${HOUR}`])
    expect(await onDisk(h)).toEqual([])
  })

  for (const [name, queue] of [
    ['with a queue', QUEUE],
    ['without one', { items: [], held: false }],
  ] as const) {
    it(`the person went on with the session in a terminal, past a push without a result, ${name}: no word of the turn cut off, now or at a later start (worfy-polish ticket 332)`, async () => {
      savedNode()
      writeRecords([{ ...RECORD, queue: { items: [...queue.items], held: false } }])
      const cut = [said('ship it', 3), call('t-push', 'Bash', { command: 'git push origin main' }, 2)]
      writeTranscript(cut)
      const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
      expect(await continuity(h).run()).toMatchObject([{ outcome: 'interrupted', reason: '`git push origin main` may or may not have run' }])
      await crash(h)

      writeTranscript([...cut, said('Do not push, we are done here', 1)])
      const next = app('interrupt', [{ sessionId: SDK, cwd: repo }])
      expect(await continuity(next).run()).toMatchObject([{ outcome: 'interrupted', reason: WORKED }])
      expect(next.requests).toEqual([])
      expect(viewOf(next)).toMatchObject({ state: 'closed', restart: { reason: WORKED } })
      expect(await onDisk(next)).toEqual(queue.items.length === 0 ? [] : [[NODE, 'idle', TEXTS]])
      await next.sessions.start(PROJECT, NODE)
      expect(notices(next)).toEqual([`worfy: not continued: ${WORKED}`])
      expect(queueOf(next)).toMatchObject({ items: queue.items.map(({ text }) => ({ text })), ...(queue.items.length === 0 ? {} : { paused: true }) })
      expect(prompts(next)).toEqual([])
    })
  }

  it('the chip of a Node the archive took off the Canvas is not shown at the next start, and its record goes; one hidden by hand keeps both (worfy-polish ticket 332)', async () => {
    const layoutOf = (extra: Record<string, unknown>): void =>
      writeFileSync(join(dataDir, 'layout.json'), JSON.stringify({ nodes: [{ id: NODE, kind: 'session', x: 0, y: 0, w: 340, h: 220, data: { origin: 'worfy', vendor: 'claude', sessionId: SDK }, ...extra }] }))
    writeTranscript([said('go on', 62)])
    for (const [extra, vendorSessionId, stays] of [
      [{ hidden: true }, SDK, true],
      [{ archived: { at: 1, rule: 'idle', batch: 'b-1' } }, SDK, false],
      [{ archived: { at: 1, rule: 'idle', batch: 'b-1' } }, null, false],
    ] as const) {
      layoutOf(extra)
      writeRecords([{ ...RECORD, vendorSessionId, queue: QUEUE, lastEventAt: TOO_OLD }])
      const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
      expect(await continuity(h).run()).toMatchObject([stays ? { outcome: 'interrupted', reason: HOUR } : { outcome: 'skipped', reason: `${NODE} is archived` }])
      expect(viewOf(h)?.restart?.reason).toBe(stays ? HOUR : undefined)
      other(h)
      await vi.waitFor(async () => expect(await onDisk(h)).toEqual([...(stays ? [[NODE, 'busy', TEXTS]] : []), ['node-other', 'busy', []]]), UNTIL)
      await crash(h)
    }
  })

  for (const [name, saved] of [
    ['', SDK],
    [', and its Node names another session', 'c0000000-0000-4000-8000-0000000000d6'],
  ] as const) {
    it(`worfy closed on Friday and opened on Monday${name}: the archive at the first read of the Layout leaves the Node, before and after its record is decided on; once Continue gave it all it goes as any other (worfy-polish ticket 332)`, async () => {
      const friday = Date.now() - 3 * 24 * 60 * MINUTE
      savedNode({ origin: 'worfy', vendor: 'claude', sessionId: saved })
      writeRecords([{ ...RECORD, queue: QUEUE, lastEventAt: friday }])
      writeTranscript([said('go on', 3 * 24 * 60)])
      const h = app('interrupt', [{ sessionId: saved, cwd: repo }])
      let runs = 0
      const archiver = new AutoArchiver({
        store: h.layout,
        projects: () => [{ id: PROJECT, path: repo }],
        live: () => Promise.resolve([]),
        history: () => Promise.resolve([{ sessionId: saved, lastAt: new Date(friday).toISOString() }]),
        running: () => new Set(h.registry.list().filter(({ state }) => state !== 'closed').flatMap(({ sessionId, sdkSessionId }) => (sdkSessionId === null ? [sessionId] : [sessionId, sdkSessionId]))),
        waiting: (projectId) => h.live.waitingNodes(projectId),
        workflow: () => Promise.resolve(undefined),
        bindings: () => Promise.resolve(new Map()),
        settings: () => ({ idleMs: 24 * 60 * MINUTE, ticketDone: true }),
        batchId: () => `b-${(runs += 1)}`,
        worktreeFailures: () => 0,
      })
      const run = (): Promise<number> => archiver.run({ id: PROJECT, path: repo })
      h.layout.get(PROJECT)
      expect(await run()).toBe(0)
      await continuity(h).run()
      expect(viewOf(h)?.restart?.reason).toBe(saved === SDK ? HOUR : `its Node names the session ${saved}, not ${SDK} that the restart cut off`)
      expect(await run()).toBe(0)
      expect(runs).toBe(0)

      await h.sessions.start(PROJECT, NODE)
      expect(queueOf(h).items).toMatchObject(QUEUE.items.map(({ text }) => ({ text })))
      expect(await run()).toBe(0)
      h.registry.closeAll()
      await vi.waitFor(() => expect(viewOf(h)?.state).toBe('closed'), UNTIL)
      expect(await run()).toBe(1)
    })
  }

  it('layout.json cannot be read at a start: the record stays, and the start that reads it shows the chip with the queue (worfy-polish ticket 332)', async () => {
    writeTranscript([said('go on', 62)])
    writeRecords([{ ...RECORD, queue: QUEUE, lastEventAt: TOO_OLD }])
    const file = join(dataDir, 'layout.json')
    mkdirSync(file)
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    expect(await continuity(h).run()).toMatchObject([{ outcome: 'skipped', reason: expect.stringMatching(/^E[A-Z]+/u) }])
    other(h)
    await vi.waitFor(async () => expect(await onDisk(h)).toEqual([[NODE, 'busy', TEXTS], ['node-other', 'busy', []]]), UNTIL)
    await crash(h)

    rmdirSync(file)
    savedNode()
    const next = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    const outcomes = await continuity(next).run()
    expect(outcomes.find(({ nodeId }) => nodeId === NODE)).toMatchObject({ outcome: 'interrupted', reason: HOUR })
    expect(viewOf(next)?.restart?.reason).toBe(HOUR)
  })

  it('a start refused after a pause that is over: its age counts again at the start after it (worfy-polish ticket 332)', async () => {
    savedNode()
    writeRecords([{ ...RECORD, queue: QUEUE, paused: true }])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    await continuity(h, { node: () => Promise.reject(new Error('signed out')) }).run()
    await h.live.settled()
    expect(JSON.parse(readFileSync(join(dataDir, LIVE_SESSIONS_FILE), 'utf8'))).toMatchObject({ sessions: [{ ...RECORD, queue: QUEUE }] })
    expect(readFileSync(join(dataDir, LIVE_SESSIONS_FILE), 'utf8')).not.toContain('paused')
  })

  it('the chip and what it holds outlast other Sessions and further restarts, until Continue gives it: then nothing is left (worfy-polish ticket 332)', async () => {
    savedNode()
    writeTranscript([said('go on', 62)])
    writeRecords([{ ...RECORD, queue: QUEUE, lastEventAt: TOO_OLD }])
    for (let times = 0; times < 2; times++) {
      const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
      expect(await continuity(h).run()).toMatchObject([{ outcome: 'interrupted', reason: HOUR }])
      other(h)
      await vi.waitFor(async () => expect(await onDisk(h)).toEqual([[NODE, 'busy', TEXTS], ['node-other', 'busy', []]]), UNTIL)
      await crash(h)
      // The other Session is not this test's.
      writeRecords((JSON.parse(readFileSync(join(dataDir, LIVE_SESSIONS_FILE), 'utf8')) as { sessions: LiveSession[] }).sessions.filter(({ nodeId }) => nodeId === NODE))
    }
    const last = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    await continuity(last).run()
    expect(viewOf(last)).toMatchObject({ state: 'closed', restart: { reason: HOUR } })
    await last.sessions.start(PROJECT, NODE)
    await vi.waitFor(() => expect(prompts(last)).toEqual([expect.stringMatching(/^worfy restarted at/u)]), UNTIL)
    // The Session's own record, its queue once.
    expect(await onDisk(last)).toEqual([[NODE, 'busy', TEXTS]])
  })

  it('a refused start leaves its record whole, whatever else is told of or works; the next start of worfy tries again (worfy-polish ticket 332)', async () => {
    savedNode()
    writeRecords([{ ...RECORD, queue: QUEUE }])
    writeTranscript([said('go on', 3)])
    const refuses = { node: () => Promise.reject(new Error('the folder is gone')) }
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    expect(await continuity(h, refuses).run()).toMatchObject([{ outcome: 'interrupted', reason: 'the folder is gone' }])
    h.live.node({ projectId: PROJECT, nodeId: 'node-idle', vendor: 'claude', sessionId: 's-idle', sdkSessionId: null, state: 'idle', error: null, cwd: repo, model: null, version: 1 })
    expect(await onDisk(h)).toEqual([[NODE, 'busy', TEXTS]])
    await crash(h)
    const next = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    expect(await continuity(next).run()).toMatchObject([{ outcome: 'continued' }])
    await vi.waitFor(() => expect(prompts(next)).toEqual([expect.stringMatching(/^worfy restarted at/u)]), UNTIL)
  })

  it('a start that was refused does not count against the cap: after two of them the third start of worfy goes on (worfy-polish ticket 332)', async () => {
    savedNode()
    writeRecords([{ ...RECORD, state: 'idle', queue: QUEUE }])
    for (let times = 0; times < 2; times++) {
      const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
      expect(await continuity(h, { node: () => Promise.reject(new Error('signed out')) }).run()).toMatchObject([{ reason: 'signed out' }])
      await crash(h)
      expect(JSON.parse(readFileSync(join(dataDir, LIVE_SESSIONS_FILE), 'utf8'))).toMatchObject({ sessions: [{ continuedAt: [] }] })
    }
    expect(await continuity(app('interrupt', [{ sessionId: SDK, cwd: repo }])).run()).toMatchObject([{ outcome: 'continued', reason: null }])
  })

  it('a refused start of the Orchestrator does not count either, and its turn stays in the file for the next start (worfy-polish ticket 332)', async () => {
    writeRecords([{ ...RECORD, nodeId: 'orch', kind: 'orchestrator' }])
    writeTranscript([said('go on', 3)])
    for (let times = 0; times < 2; times++) {
      const h = app('interrupt')
      expect(await continuity(h).run()).toMatchObject([{ outcome: 'skipped', reason: 'no Orchestrator in this test' }])
      other(h)
      await vi.waitFor(async () => expect(await onDisk(h)).toEqual([['node-other', 'busy', []], ['orch', 'busy', []]]), UNTIL)
      await crash(h)
      expect(JSON.parse(readFileSync(join(dataDir, LIVE_SESSIONS_FILE), 'utf8'))).toMatchObject({ sessions: [{}, { continuedAt: [] }] })
      writeRecords([{ ...RECORD, nodeId: 'orch', kind: 'orchestrator' }])
    }
  })

  it('Continue whose Session refuses the queue, and a restart after it: the next start gives the queue alone, never the message again (worfy-polish ticket 332)', async () => {
    savedNode()
    writeRecords([{ ...RECORD, queue: QUEUE, lastEventAt: TOO_OLD }])
    writeTranscript([said('go on', 62)])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    await continuity(h).run()
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.spyOn(Session.prototype, 'adoptQueue').mockImplementationOnce(() => {
      h.registry.closeAll()
      throw new Error('it closes')
    })
    await h.sessions.start(PROJECT, NODE)
    expect(prompts(h)).toHaveLength(1)
    expect(await onDisk(h)).toEqual([[NODE, 'idle', TEXTS]])
    await crash(h)
    const next = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    await continuity(next).run()
    await next.sessions.start(PROJECT, NODE)
    expect(queueOf(next)).toMatchObject({ items: [{ text: TEXTS[0] }, { text: TEXTS[1] }], paused: true })
    expect(prompts(next)).toEqual([])
  })

  it('the Session goes on and refuses the queue: the record keeps the queue alone (worfy-polish ticket 332)', async () => {
    savedNode()
    writeRecords([{ ...RECORD, queue: QUEUE }])
    writeTranscript([said('go on', 3)])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    const node: ContinuityDeps['node'] = async (projectId, nodeId, sessionId) => {
      const session = await h.sessions.started(projectId, nodeId, sessionId)
      session.close()
      return session
    }
    expect(await continuity(h, { node }).run()).toMatchObject([{ outcome: 'interrupted' }])
    expect(await onDisk(h)).toEqual([[NODE, 'idle', TEXTS]])
  })

  it('resumed from History, or its Node removed: nothing is left in the file (worfy-polish ticket 332)', async () => {
    savedNode()
    writeRecords([{ ...RECORD, queue: QUEUE, lastEventAt: TOO_OLD }])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    await continuity(h).run()
    expect(await onDisk(h)).toEqual([[NODE, 'busy', TEXTS]])
    await h.sessions.resume(PROJECT, SDK)
    expect(await onDisk(h)).toEqual([])
    // Held once more, by a pause pressed again in the middle of a lift: the Node has nothing left to give.
    h.live.hold(PROJECT, { ...RECORD, queue: QUEUE })
    h.sessions.interrupted(PROJECT, NODE, { at: Date.now(), reason: 'the Project is paused', sessionId: SDK, delivery: { text: null, queue: { items: [], paused: false, lostImages: 0 }, before: [], after: [] } })
    expect(await onDisk(h)).toEqual([])
    await crash(h)

    writeFileSync(join(dataDir, 'layout.json'), JSON.stringify({ nodes: [] }))
    writeRecords([{ ...RECORD, queue: QUEUE }])
    const next = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    expect(await continuity(next).run()).toMatchObject([{ outcome: 'skipped' }])
    other(next)
    await vi.waitFor(async () => expect(await onDisk(next)).toEqual([['node-other', 'busy', []]]), UNTIL)
  })

  it('a record that could not be decided on (its transcript failed to read) stays for the next start (worfy-polish ticket 332)', async () => {
    savedNode()
    writeRecords([{ ...RECORD, queue: QUEUE }])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    expect(await continuity(h, { transcript: () => Promise.reject(new Error('EIO')) }).run()).toMatchObject([{ outcome: 'skipped', reason: 'EIO' }])
    other(h)
    await vi.waitFor(async () => expect(await onDisk(h)).toEqual([[NODE, 'busy', TEXTS], ['node-other', 'busy', []]]), UNTIL)
  })

  for (const [name, queue, moment] of [
    ['before its record is reached', QUEUE, 'before'],
    ['while the previous process is waited for', QUEUE, 'during'],
    ['and had no queue', { items: [], held: false }, 'before'],
  ] as const) {
    it(`a person wrote in the Node ${name}: no word of the turn cut off, its queue back, held, and a crash then tells it nothing either (worfy-polish ticket 332)`, async () => {
      savedNode()
      writeRecords([{ ...RECORD, queue: { items: [...queue.items], held: false } }])
      // The push of the turn cut off is behind what the person wrote since: it is not the last turn any more.
      writeTranscript([said('ship it', 3), call('t-push', 'Bash', { command: 'git push origin main' }, 2), said('Do not push. What is the status?', 1)])
      const h = app('turn', [{ sessionId: SDK, cwd: repo }])
      const write = async (): Promise<void> => {
        const session = await h.sessions.started(PROJECT, NODE)
        session.send('Do not push. What is the status?')
        await vi.waitFor(() => expect(viewOf(h)?.state).toBe('idle'), UNTIL)
      }
      if (moment === 'before') {
        await write()
        // A crash now: the turn cut off is not continued by the next start.
        expect(await onDisk(h)).toEqual(queue.items.length === 0 ? [] : [[NODE, 'idle', TEXTS]])
      }
      const transcript = vi.fn(() => Promise.resolve({ entries: [], subagents: [] }))
      const previous = async () => (moment === 'during' && (await write()), null)
      expect(await continuity(h, { transcript, previous }).run()).toMatchObject([{ outcome: 'interrupted', reason: WORKED }])
      expect(transcript).toHaveBeenCalledTimes(moment === 'during' ? 1 : 0)
      expect(prompts(h)).toEqual(['Do not push. What is the status?'])
      expect(queueOf(h)).toMatchObject({ items: queue.items.map(({ text }) => ({ text })), ...(queue.items.length === 0 ? {} : { paused: true }) })
      // Told without a queue too: the push of the turn cut off has no result.
      expect(notices(h)).toEqual([`worfy: not continued: ${WORKED}`])
      expect(await onDisk(h)).toEqual(queue.items.length === 0 ? [] : [[NODE, 'idle', TEXTS]])
    })
  }

  it('a person wrote in the Node and closed it before its record is reached: the chip, and Continue gives the queue alone (worfy-polish ticket 332)', async () => {
    savedNode()
    writeRecords([{ ...RECORD, queue: QUEUE }])
    const h = app('turn', [{ sessionId: SDK, cwd: repo }])
    ;(await h.sessions.started(PROJECT, NODE)).send('What is the status?')
    await vi.waitFor(() => expect(viewOf(h)?.state).toBe('idle'), UNTIL)
    h.sessions.close(NODE)
    await vi.waitFor(() => expect(viewOf(h)?.state).toBe('closed'), UNTIL)
    expect(await continuity(h).run()).toMatchObject([{ outcome: 'interrupted', reason: WORKED }])
    expect(viewOf(h)).toMatchObject({ state: 'closed', restart: { reason: WORKED } })
    expect(await onDisk(h)).toEqual([[NODE, 'idle', TEXTS]])
    await h.sessions.start(PROJECT, NODE)
    expect(prompts(h)).toEqual(['What is the status?'])
    expect(queueOf(h)).toMatchObject({ items: [{ text: TEXTS[0] }, { text: TEXTS[1] }], paused: true })
  })

  it('the restart is delivered once: a start after Continue delivered it, the Session closed in between, sends nothing more', async () => {
    savedNode()
    writeRecords([{ ...RECORD, lastEventAt: Date.now() - 61 * MINUTE }])
    writeTranscript([said('go on', 62)])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    await continuity(h).run()
    await h.sessions.start(PROJECT, NODE)
    await vi.waitFor(() => expect(prompts(h)).toHaveLength(1), UNTIL)
    // The continued turn runs (the fake agent waits for an Interrupt): stop it, then close the Session.
    await h.registry.get(viewOf(h)?.sessionId ?? '').interrupt()
    await vi.waitFor(() => expect(viewOf(h)?.state).toBe('idle'), UNTIL)
    h.sessions.close(NODE)
    await vi.waitFor(() => expect(viewOf(h)?.state).toBe('closed'), UNTIL)
    await h.sessions.start(PROJECT, NODE)
    await vi.waitFor(() => expect(h.requests).toHaveLength(2), UNTIL)
    expect(prompts(h)).toHaveLength(1)
    expect(notices(h).filter((line) => line.startsWith('worfy: not continued'))).toHaveLength(1)
  })

  it('resumed from History instead of Continue: the restart is not delivered then, nor at a later start', async () => {
    savedNode()
    writeRecords([{ ...RECORD, lastEventAt: Date.now() - 61 * MINUTE }])
    writeTranscript([said('go on', 62)])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    let mark: Parameters<ContinuityDeps['interrupted']> | null = null
    await continuity(h, { interrupted: (...args) => h.sessions.interrupted(...(mark = args)) }).run()
    await h.sessions.resume(PROJECT, SDK)
    expect(viewOf(h)?.restart).toBeUndefined()
    // The same mark once more gives nothing: not to the Session that runs, and not after its close.
    const queue = { items: [{ id: 'q1', text: 'and then the docs', attachments: [] }], paused: false, lostImages: 0 }
    const [projectId, nodeId, dropped] = mark as unknown as Parameters<ContinuityDeps['interrupted']>
    const late = { ...dropped, delivery: { ...dropped.delivery, queue } }
    h.sessions.interrupted(projectId, nodeId, late)
    expect(h.registry.get(viewOf(h)?.sessionId ?? '').queued().items).toEqual([])
    h.sessions.close(NODE)
    await vi.waitFor(() => expect(viewOf(h)?.state).toBe('closed'), UNTIL)
    await h.sessions.start(PROJECT, NODE)
    expect(h.requests).toEqual([{ resume: SDK }, { resume: SDK }])
    expect(prompts(h)).toEqual([])
    expect(notices(h)).toEqual([])
  })
})

describe('the session of the Node and the session the restart cut off', () => {
  it('the Node keeps no session id yet (a crash before layout.json was written): the cut-off session is resumed, never a new one', async () => {
    savedNode({ origin: 'worfy', vendor: 'claude' })
    writeRecords([RECORD])
    writeTranscript([said('go on', 3)])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    expect(await continuity(h).run()).toMatchObject([{ outcome: 'continued', reason: null }])
    expect(h.requests).toEqual([{ resume: SDK }])
    await vi.waitFor(() => expect(prompts(h)).toHaveLength(1), UNTIL)
  })

  it('the Node keeps no session id and is not continued by itself: Continue resumes the cut-off session', async () => {
    savedNode({ origin: 'worfy', vendor: 'claude' })
    writeRecords([{ ...RECORD, lastEventAt: Date.now() - 61 * MINUTE }])
    writeTranscript([said('go on', 62)])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    expect(await continuity(h).run()).toMatchObject([{ outcome: 'interrupted' }])
    expect(viewOf(h)).toMatchObject({ state: 'closed', sdkSessionId: SDK })
    await h.sessions.start(PROJECT, NODE)
    expect(h.requests).toEqual([{ resume: SDK }])
    await vi.waitFor(() => expect(prompts(h)).toHaveLength(1), UNTIL)
  })

  it('the Node names another session than the record: «Interrupted», nothing sent; Continue resumes the Node’s own session with the queue held', async () => {
    const OTHER = 'c0000000-0000-4000-8000-0000000000d6'
    savedNode({ origin: 'worfy', vendor: 'claude', sessionId: OTHER })
    writeRecords([{ ...RECORD, queue: { items: [{ text: 'after that, the tests', files: [], images: [] }], held: false } }])
    writeTranscript([said('go on', 3)])
    const h = app('interrupt', [
      { sessionId: SDK, cwd: repo },
      { sessionId: OTHER, cwd: repo },
    ])
    const reason = `its Node names the session ${OTHER}, not ${SDK} that the restart cut off`
    expect(await continuity(h).run()).toMatchObject([{ outcome: 'interrupted', reason }])
    expect(h.requests).toEqual([])
    expect(viewOf(h)).toMatchObject({ state: 'closed', restart: { reason } })

    await h.sessions.start(PROJECT, NODE)
    expect(h.requests).toEqual([{ resume: OTHER }])
    await vi.waitFor(() => expect(notices(h)).toEqual([`worfy: not continued: ${reason}`]), UNTIL)
    expect(prompts(h)).toEqual([])
    expect(h.registry.get(viewOf(h)?.sessionId ?? '').queued()).toMatchObject({ items: [{ text: 'after that, the tests' }], paused: true })
  })
})

describe('what the continuation leaves alone or waits for', () => {
  it('a Session a Run owns is left to the Run', async () => {
    savedNode()
    writeRecords([{ ...RECORD, kind: 'orchestrator', runId: makeRunId(new Date(), 'abcdef') }])
    writeTranscript([said('go on', 3)])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    const orchestrator = vi.fn(() => Promise.reject(new Error('the Run continues it')))
    const node = vi.fn(() => Promise.reject(new Error('the Run continues it')))
    expect(await continuity(h, { orchestrator, node }).run()).toMatchObject([{ outcome: 'skipped' }])
    expect(orchestrator).not.toHaveBeenCalled()
    expect(node).not.toHaveBeenCalled()
    expect(h.requests).toEqual([])
  })

  it('the previous process of the Session still runs: the continuation waits for its exit', async () => {
    savedNode()
    writeRecords([RECORD])
    writeTranscript([said('go on', 3)])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    let exit: (gone: boolean) => void = () => undefined
    const exited = vi.fn<ContinuityDeps['exited']>(() => new Promise<boolean>((done) => (exit = done)))
    const kill = vi.fn()
    const running = continuity(h, { previous: () => Promise.resolve({ pid: 4242, orphan: true }), exited, kill }).run()
    await vi.waitFor(() => expect(exited).toHaveBeenCalledTimes(1), UNTIL)
    expect(h.requests).toEqual([])
    exit(true)
    expect(await running).toMatchObject([{ outcome: 'continued' }])
    expect(h.requests).toEqual([{ resume: SDK }])
    expect(kill).not.toHaveBeenCalled()
  })

  it('a previous process that does not exit is killed; one that still runs after that, or that another program runs, keeps the Session from going on', async () => {
    savedNode()
    writeRecords([RECORD])
    writeTranscript([said('go on', 3)])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    const kill = vi.fn()
    const exited = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    expect(await continuity(h, { previous: () => Promise.resolve({ pid: 4242, orphan: true }), exited, kill }).run()).toMatchObject([{ outcome: 'continued' }])
    expect(kill).toHaveBeenCalledTimes(1)

    const other = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    writeRecords([RECORD])
    const stubborn = continuity(other, { previous: () => Promise.resolve({ pid: 4242, orphan: true }), exited: () => Promise.resolve(false), kill: () => undefined })
    expect(await stubborn.run()).toMatchObject([{ outcome: 'interrupted', reason: 'its previous Claude Code process (pid 4242) did not exit' }])
    // The start after that one: a start decides on a record once.
    const later = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    const foreign = continuity(later, { previous: () => Promise.resolve({ pid: 77, orphan: false }) })
    expect(await foreign.run()).toMatchObject([{ outcome: 'interrupted', reason: 'it runs in another program (pid 77)' }])
    expect([...other.requests, ...later.requests]).toEqual([])
  })
})

describe('a paused Project (worfy-polish ticket 183)', () => {
  /** The pause of the test's Project, and what the Orchestrator of it was given. */
  function pause(paused = true) {
    const given: string[] = []
    const session = { send: (text: string) => given.push(text), notice: (text: string) => given.push(`notice: ${text}`), adoptQueue: (queue: { items: readonly { text: string }[]; paused: boolean }) => given.push(`${queue.paused ? 'held queue' : 'queue'}: ${queue.items.map((item) => item.text).join(', ')}`) }
    const state = { paused, untouched: true, given, opened: 0, run: 'none' as 'none' | 'owns' | 'cut-off' | 'unknown', released: [] as string[], kept: [] as LiveSession[] }
    return {
      state,
      deps: {
        paused: () => state.paused,
        untouched: () => state.untouched,
        run: () => state.run,
        hold: (_projectId: string, record: LiveSession) => void state.kept.push(record),
        release: (_projectId: string, nodeId: string) => void state.released.push(nodeId),
        orchestrator: () => {
          state.opened += 1
          return Promise.resolve(session)
        },
      } satisfies Partial<ContinuityDeps>,
    }
  }

  const PAUSED = 'the Project is paused'

  it('the Session Node cut off in a turn does not go on: the chip with Continue, nothing started, the previous process left alone; resumed, it goes on once', async () => {
    savedNode()
    writeRecords([{ ...RECORD, queue: { items: [{ text: 'after that, the tests', files: [], images: [] }], held: false } }])
    writeTranscript([said('go on', 3)])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    const { state, deps } = pause()
    const previous = vi.fn<ContinuityDeps['previous']>(() => Promise.resolve(null))
    const made = continuity(h, { ...deps, previous, untouched: (_projectId, nodeId) => nodeId !== null && h.sessions.keepsRestart(nodeId) })
    expect(await made.run()).toMatchObject([{ outcome: 'interrupted', reason: PAUSED }])
    expect(h.requests).toEqual([])
    expect(previous).not.toHaveBeenCalled()
    expect(viewOf(h)).toMatchObject({ state: 'closed', restart: { reason: PAUSED } })
    expect(made.heldProjects()).toEqual([PROJECT])

    // Told while the Project is still paused, the lift does nothing.
    expect(await made.resume(PROJECT)).toEqual([])
    expect(h.requests).toEqual([])

    state.paused = false
    expect(await made.resume(PROJECT)).toMatchObject([{ nodeId: NODE, outcome: 'continued', reason: null }])
    expect(h.requests).toEqual([{ resume: SDK }])
    await vi.waitFor(() => expect(prompts(h)).toHaveLength(1), UNTIL)
    expect(prompts(h)[0]).toMatch(/^worfy restarted at/u)
    expect(h.registry.get(viewOf(h)?.sessionId ?? '').queued()).toMatchObject({ items: [{ text: 'after that, the tests' }], paused: false })
    expect(viewOf(h)?.restart).toBeUndefined()
    expect(made.heldProjects()).toEqual([])
    // Counted as any continuation, and a second lift sends nothing.
    await vi.waitFor(async () => expect(JSON.parse((await textOf(join(dataDir, LIVE_SESSIONS_FILE))) ?? '{}').sessions?.[0]?.continuedAt).toHaveLength(1), UNTIL)
    expect(await made.resume(PROJECT)).toEqual([])
    expect(prompts(h)).toHaveLength(1)
  })

  it('Continue pressed on the pause goes: a start by hand; the lift then sends nothing more', async () => {
    savedNode()
    writeRecords([RECORD])
    writeTranscript([said('go on', 3)])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    const { state, deps } = pause()
    const made = continuity(h, { ...deps, untouched: (_projectId, nodeId) => nodeId !== null && h.sessions.keepsRestart(nodeId) })
    await made.run()
    await h.sessions.start(PROJECT, NODE)
    await vi.waitFor(() => expect(prompts(h)).toHaveLength(1), UNTIL)
    state.paused = false
    expect(await made.resume(PROJECT)).toMatchObject([{ outcome: 'skipped' }])
    expect(h.requests).toEqual([{ resume: SDK }])
    expect(prompts(h)).toHaveLength(1)
  })

  it('a Session that only had a queue keeps it: nothing is sent on the pause, the lift brings it back', async () => {
    savedNode()
    writeRecords([{ ...RECORD, state: 'idle', queue: { items: [{ text: 'the docs', files: [], images: [] }], held: false } }])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    const { state, deps } = pause()
    const made = continuity(h, { ...deps, untouched: () => true })
    expect(await made.run()).toMatchObject([{ outcome: 'interrupted', reason: PAUSED }])
    expect(h.requests).toEqual([])
    state.paused = false
    expect(await made.resume(PROJECT)).toMatchObject([{ outcome: 'continued' }])
    await vi.waitFor(() => expect(prompts(h)).toEqual(['the docs']), UNTIL)
  })

  it('the Orchestrator is not opened to go on; resumed, it gets the one message and its queue — its queue alone, held, when a person has worked in it meanwhile', async () => {
    const record: LiveSession = { ...RECORD, nodeId: 'orch', kind: 'orchestrator', queue: { items: [{ text: 'next', files: [], images: [] }], held: false } }
    writeRecords([record])
    writeTranscript([said('go on', 3)])
    const h = app('interrupt')
    const { state, deps } = pause()
    const made = continuity(h, deps)
    expect(await made.run()).toMatchObject([{ kind: 'orchestrator', outcome: 'interrupted', reason: PAUSED }])
    expect(state.opened).toBe(0)
    state.paused = false
    expect(await made.resume(PROJECT)).toMatchObject([{ kind: 'orchestrator', outcome: 'continued' }])
    expect(state.opened).toBe(1)
    expect(state.given).toEqual([expect.stringMatching(/^worfy restarted at/u), 'queue: next', expect.stringMatching(/^notice: worfy: restarted at .*, sent "continue"$/u)])

    const worked = pause()
    const again = continuity(app('interrupt'), worked.deps)
    await again.run()
    worked.state.paused = false
    worked.state.untouched = false
    expect(await again.resume(PROJECT)).toMatchObject([{ outcome: 'skipped' }])
    expect(worked.state.given).toEqual(['held queue: next', expect.stringMatching(/^notice: worfy: restarted at .*; the queue is back, held$/u)])
    expect(worked.state.released).toEqual(['orch'])
    expect(again.heldProjects()).toEqual([])
  })

  it('the Orchestrator opens on another session at the lift: no message, and its queue comes back held at once, not at the next occasion (worfy-polish ticket 447)', async () => {
    writeRecords([{ ...RECORD, nodeId: 'orch', kind: 'orchestrator', queue: { items: [{ text: 'next', files: [], images: [] }], held: false } }])
    writeTranscript([said('go on', 3)])
    const { state, deps } = pause()
    const made = continuity(app('interrupt'), { ...deps, replaced: () => state.opened > 0 })
    await made.run()
    state.paused = false
    expect(await made.resume(PROJECT)).toMatchObject([{ outcome: 'interrupted', reason: 'the Orchestrator runs another session now' }])
    expect(state.given).toEqual(['held queue: next', expect.stringMatching(/; the queue is back, held$/u)])
    expect(made.heldProjects()).toEqual([])
  })

  it('the queue of an Orchestrator a person worked in waits while a Run owns it, and while the Orchestrator does not open; nothing of it is lost', async () => {
    writeRecords([{ ...RECORD, nodeId: 'orch', kind: 'orchestrator', queue: { items: [{ text: 'next', files: [], images: [] }], held: false } }])
    writeTranscript([said('go on', 3)])
    const h = app('interrupt')
    const { state, deps } = pause()
    let opens = false
    const made = continuity(h, { ...deps, orchestrator: () => (opens ? deps.orchestrator() : Promise.reject(new Error('no Orchestrator yet'))) })
    await made.run()
    state.paused = false
    state.untouched = false
    state.run = 'owns'
    expect(await made.resume(PROJECT)).toMatchObject([{ outcome: 'skipped', reason: 'an Autopilot run took the Orchestrator over; what the restart cut off is not continued; an Autopilot run owns the Orchestrator; its queue of before the restart waits' }])
    // A restart now: the message of before the first one is not in the file any more.
    expect(state.kept.at(-1)).toMatchObject({ nodeId: 'orch', state: 'idle', queue: { items: [{ text: 'next' }], held: true } })
    state.run = 'none'
    expect(await made.resume(PROJECT)).toMatchObject([{ outcome: 'skipped', reason: 'no Orchestrator yet' }])
    expect(state.given).toEqual([])
    expect(state.released).toEqual([])
    expect(made.heldProjects()).toEqual([PROJECT])
    // Judged already: the message of the restart does not come back with the queue.
    state.untouched = true
    opens = true
    expect(await made.resume(PROJECT)).toMatchObject([{ outcome: 'skipped', reason: 'its queue of before the restart is back, held' }])
    expect(state.given).toEqual(['held queue: next', expect.stringMatching(/; the queue is back, held$/u)])
    expect(state.released).toEqual(['orch'])
  })

  it('a Run that takes the Orchestrator while it opens gets no queue either', async () => {
    writeRecords([{ ...RECORD, nodeId: 'orch', kind: 'orchestrator', queue: { items: [{ text: 'next', files: [], images: [] }], held: false } }])
    writeTranscript([said('go on', 3)])
    const { state, deps } = pause()
    const made = continuity(app('interrupt'), {
      ...deps,
      orchestrator: () => {
        state.run = 'owns'
        return deps.orchestrator()
      },
    })
    await made.run()
    state.paused = false
    state.untouched = false
    expect(await made.resume(PROJECT)).toMatchObject([{ outcome: 'skipped' }])
    expect(state.given).toEqual([])
    expect(made.heldProjects()).toEqual([PROJECT])
  })

  it('a queue the pause held, and a Run that owns the Orchestrator at the start after the lift: it waits for the end of the Run', async () => {
    writeRecords([{ ...RECORD, nodeId: 'orch', kind: 'orchestrator', state: 'idle', queue: { items: [{ text: 'next', files: [], images: [] }], held: true }, paused: true }])
    const { state, deps } = pause(false)
    state.run = 'owns'
    const made = continuity(app('interrupt'), deps)
    expect(await made.run()).toMatchObject([{ outcome: 'interrupted', reason: 'an Autopilot run owns the Orchestrator; its queue of before the restart waits' }])
    expect(state.given).toEqual([])
    expect(state.kept).toMatchObject([{ nodeId: 'orch' }])
    state.run = 'none'
    await made.resume(PROJECT)
    expect(state.given).toEqual(['held queue: next', expect.stringMatching(/; the queue is back, held$/u)])
    expect(state.released).toEqual(['orch'])
    expect(made.heldProjects()).toEqual([])
  })

  const ORCH: LiveSession = { ...RECORD, nodeId: 'orch', kind: 'orchestrator' }
  const item = (text: string) => ({ text, files: [], images: [] })
  /** The queue of an Orchestrator a person worked in on the pause, as live-sessions.json keeps it. */
  const WAITING: LiveSession = { ...ORCH, state: 'idle', queue: { items: [item('next')], held: true }, lastEventAt: Date.now() - 300 * MINUTE, paused: true }
  const RUN_RECORD: LiveSession = { ...ORCH, vendorSessionId: 'run-session', runId: makeRunId(new Date('2026-12-03T00:00:00Z'), 'abc123') }

  for (const [name, paused] of [
    ['at the start', false],
    ['at the lift', true],
  ] as const) {
    it(`a restart in the middle of a Run, the queue of before the first one beside its record: it is not given ${name}, before the Run is known and while it has a claim, and goes back held after it`, async () => {
      writeRecords([RUN_RECORD, WAITING])
      const { state, deps } = pause(paused)
      state.run = 'unknown'
      const made = continuity(app('interrupt'), deps)
      await made.run()
      state.paused = false
      await made.resume(PROJECT)
      state.run = 'owns'
      await made.resume(PROJECT)
      expect(state.opened).toBe(0)
      expect(state.released).toEqual([])
      expect(state.kept.at(-1)).toMatchObject({ nodeId: 'orch', state: 'idle', runId: null, queue: { items: [{ text: 'next' }], held: true } })
      state.run = 'none'
      await made.resume(PROJECT)
      expect(state.given).toEqual(['held queue: next', expect.stringMatching(/; the queue is back, held$/u)])
      expect(state.released).toEqual(['orch'])
    })
  }

  // The Run goes on by its Journal and with none of the queue: a person's message in it would be lost (worfy-polish ticket 298).
  for (const [name, before, back] of [
    ['', [], 'mine'],
    [', behind the one that waited since a restart before', [WAITING], 'next, mine'],
  ] as const) {
    it(`a restart in the middle of a Run, a person's message in the queue of its Orchestrator: it goes back held after the Run${name}, and nothing goes to the Run`, async () => {
      writeRecords([{ ...RUN_RECORD, queue: { items: [item('mine')], held: false } }, ...before])
      const { state, deps } = pause(false)
      state.run = 'owns'
      const made = continuity(app('interrupt'), deps)
      expect(await made.run()).toMatchObject([{ outcome: 'skipped', reason: expect.stringMatching(/^the Run .+ owns it$/u) }, { outcome: 'interrupted', reason: 'an Autopilot run owns the Orchestrator; its queue of before the restart waits' }])
      expect(state.opened).toBe(0)
      expect(state.given).toEqual([])
      // Kept for a second restart in the same Run.
      expect(state.kept).toMatchObject([{ nodeId: 'orch', state: 'idle', runId: null, queue: { items: back.split(', ').map((text) => ({ text })), held: true } }])
      state.run = 'none'
      await made.resume(PROJECT)
      expect(state.given).toEqual([`held queue: ${back}`, expect.stringMatching(/; the queue is back, held$/u)])
      expect(state.released).toEqual(['orch'])
    })
  }

  it('a held Orchestrator whose Run is not known yet waits whole, its message included; a claim that comes out then leaves the queue alone', async () => {
    writeRecords([{ ...ORCH, queue: { items: [item('next')], held: false } }])
    writeTranscript([said('go on', 3)])
    const first = pause()
    const made = continuity(app('interrupt'), first.deps)
    await made.run()
    first.state.paused = false
    first.state.run = 'unknown'
    expect(await made.resume(PROJECT)).toEqual([])
    expect(made.heldProjects()).toEqual([PROJECT])
    first.state.run = 'none'
    expect(await made.resume(PROJECT)).toMatchObject([{ outcome: 'continued' }])
    expect(first.state.given[0]).toMatch(/^worfy restarted at/u)

    // The next start after the lift, the record still marked: the same.
    writeRecords([{ ...ORCH, queue: { items: [item('next')], held: false }, paused: true }])
    const second = pause(false)
    second.state.run = 'unknown'
    const later = continuity(app('interrupt'), second.deps)
    expect(await later.run()).toMatchObject([{ outcome: 'interrupted', reason: 'whether an Autopilot run owns the Orchestrator is not known yet' }])
    second.state.run = 'owns'
    await later.resume(PROJECT)
    second.state.run = 'none'
    await later.resume(PROJECT)
    expect(second.state.given).toEqual(['held queue: next', expect.stringMatching(/; the queue is back, held$/u)])
  })

  it('a turn of the person, and the queue of before beside it: the hour holds for the turn, not for the queue; within it one message goes, the queues together and held', async () => {
    const own: LiveSession = { ...ORCH, queue: { items: [item('mine')], held: false } }
    writeTranscript([said('go on', 62)])
    writeRecords([{ ...own, lastEventAt: Date.now() - 61 * MINUTE }, WAITING])
    const old = pause()
    const refused = continuity(app('interrupt'), old.deps)
    expect(await refused.run()).toMatchObject([{ outcome: 'interrupted', reason: 'it was cut off more than an hour before worfy started again' }])
    // No message goes, but no queued one is lost either: the turn's own stands behind the one that waited.
    expect(old.state.kept).toMatchObject([{ state: 'idle', queue: { items: [{ text: 'next' }, { text: 'mine' }], held: true } }])
    old.state.paused = false
    await refused.resume(PROJECT)
    expect(old.state.given).toEqual(['held queue: next, mine', expect.stringMatching(/; the queue is back, held$/u)])

    writeRecords([own, WAITING])
    const fresh = pause()
    const made = continuity(app('interrupt'), fresh.deps)
    expect(await made.run()).toMatchObject([{ outcome: 'interrupted', reason: PAUSED }])
    expect(fresh.state.kept).toMatchObject([{ state: 'busy', queue: { items: [{ text: 'next' }, { text: 'mine' }], held: true } }])
    fresh.state.paused = false
    expect(await made.resume(PROJECT)).toMatchObject([{ outcome: 'continued' }])
    expect(fresh.state.given).toEqual([expect.stringMatching(/^worfy restarted at/u), 'held queue: next, mine', expect.stringMatching(/sent "continue"$/u)])
  })

  // Either of the two may be the one a person interrupted; neither, and nothing says so (worfy-polish ticket 481).
  for (const [name, mine, waited] of [
    ['the queue of the turn', true, false],
    ['the queue that waited', false, true],
    ['neither', false, false],
  ] as const) {
    const held = (text: string, interrupted: boolean): LiveSession['queue'] => ({ items: [item(text)], held: true, ...(interrupted ? { interrupted: true } : {}) })
    for (const [whose, own] of [
      ['of a Run', RUN_RECORD],
      ['of a turn of the person', ORCH],
    ] as const) {
      it(`two queues of an Orchestrator put together, the record ${whose}, an Interrupt held ${name}: the one queue ${mine || waited ? 'keeps that' : 'says nothing of one'}`, async () => {
        writeTranscript([said('go on', 3)])
        writeRecords([{ ...own, queue: held('mine', mine) }, { ...WAITING, queue: held('next', waited) }])
        const { state, deps } = pause()
        const taken: unknown[] = []
        const orchestrator = async () => ({ ...(await deps.orchestrator()), adoptQueue: (queue: unknown) => void taken.push(queue) })
        const made = continuity(app('interrupt'), { ...deps, orchestrator })
        await made.run()
        const kept481 = mine || waited ? { interrupted: true } : {}
        expect(state.kept.at(-1)?.queue).toEqual({ items: [item('next'), item('mine')], held: true, ...kept481 })
        state.paused = false
        await made.resume(PROJECT)
        expect(taken).toEqual([expect.objectContaining({ paused: true, items: [expect.objectContaining({ text: 'next' }), expect.objectContaining({ text: 'mine' })], ...kept481 })])
        if (!mine && !waited) expect(taken[0]).not.toHaveProperty('interrupted')
      })
    }
  }

  it('a person interrupted a turn with only the word of an Update queued, and the restart drops that word: the queue that waited, which nobody interrupted, says nothing of one (worfy-polish ticket 481)', async () => {
    const word = 'Update 0.8.0 is ready'
    writeRecords([{ ...ORCH, state: 'idle', queue: { items: [item(word)], held: true, interrupted: true } }, WAITING])
    const { state, deps } = pause()
    const wave: ContinuityDeps['wave'] = { restart: () => Promise.resolve(null), over: () => (text) => text === word, continued: () => [], note: () => undefined, brief: () => Promise.resolve(null) }
    await continuity(app('interrupt'), { ...deps, wave }).run()
    expect(state.kept.at(-1)?.queue).toEqual({ items: [item('next')], held: true })
  })

  const CUT_OFF = 'an Autopilot run a restart cut off waits for Resume or Discard'
  const TOOK = 'an Autopilot run took the Orchestrator over; what the restart cut off is not continued'
  const RESTARTED = expect.stringMatching(/^worfy restarted at/u)

  for (const [name, queue] of [
    ['a turn', []],
    ['a turn with a queue', [item('next')]],
  ] as const) {
    const record: LiveSession = { ...ORCH, queue: { items: [...queue], held: false } }

    /** The turn held by the pause, the pause lifted while a Run cut off earlier waits for a person. */
    const lifted = async () => {
      writeRecords([record])
      writeTranscript([said('go on', 3)])
      const { state, deps } = pause()
      const made = continuity(app('interrupt'), deps)
      await made.run()
      state.paused = false
      state.run = 'cut-off'
      expect(await made.resume(PROJECT)).toEqual([{ projectId: PROJECT, nodeId: 'orch', kind: 'orchestrator', outcome: 'interrupted', reason: CUT_OFF }])
      expect(state.opened).toBe(0)
      expect(state.released).toEqual([])
      expect(state.kept.at(-1)).toEqual(record)
      expect(made.heldProjects()).toEqual([PROJECT])
      return { state, made }
    }

    it(`${name}, and a Run cut off that waits for a person: held at the lift with that reason; Discard, and it goes on`, async () => {
      const { state, made } = await lifted()
      state.run = 'none'
      expect(await made.resume(PROJECT)).toMatchObject([{ outcome: 'continued', reason: null }])
      expect(state.given).toEqual([RESTARTED, ...queue.map(({ text }) => `queue: ${text}`), expect.stringMatching(/sent "continue"$/u)])
      expect(new Set(state.released)).toEqual(new Set(['orch']))
      expect(made.heldProjects()).toEqual([])
    })

    it(`${name}, and a Run cut off that a person resumes: the Run takes the Orchestrator, the turn is reported, a queue comes back held after the Run`, async () => {
      const { state, made } = await lifted()
      state.run = 'owns'
      const queueWaits = '; an Autopilot run owns the Orchestrator; its queue of before the restart waits'
      expect(await made.resume(PROJECT)).toMatchObject([{ outcome: 'skipped', reason: `${TOOK}${queue.length === 0 ? '' : queueWaits}` }])
      expect(state.opened).toBe(0)
      expect(state.released).toEqual(queue.length === 0 ? ['orch'] : [])
      // The Run has worked in it by its end.
      state.run = 'none'
      state.untouched = false
      expect(await made.resume(PROJECT)).toMatchObject(queue.length === 0 ? [] : [{ outcome: 'skipped', reason: 'its queue of before the restart is back, held' }])
      expect(state.given).toEqual(queue.length === 0 ? [] : ['held queue: next', expect.stringMatching(/; the queue is back, held$/u)])
      expect(state.released).toEqual(['orch'])
      expect(made.heldProjects()).toEqual([])
    })

    it(`${name}, and a Run cut off: a person works in the Orchestrator before the Discard, and it gets no message`, async () => {
      const { state, made } = await lifted()
      state.untouched = false
      expect(await made.resume(PROJECT)).toMatchObject([{ outcome: 'interrupted', reason: CUT_OFF }])
      state.run = 'none'
      expect(await made.resume(PROJECT)).toMatchObject([{ outcome: 'skipped', reason: 'it has worked since, started by hand' }])
      expect(state.given).toEqual(queue.length === 0 ? [] : ['held queue: next', expect.stringMatching(/; the queue is back, held$/u)])
      expect(state.released).toEqual(['orch'])
      expect(made.heldProjects()).toEqual([])
    })

    it(`${name}, and a Run still cut off at the start after the lift: held with that reason, its age that of before; Discard, and it goes on`, async () => {
      writeRecords([{ ...record, lastEventAt: Date.now() - 300 * MINUTE, paused: true }])
      writeTranscript([said('go on', 301)])
      const { state, deps } = pause(false)
      state.run = 'cut-off'
      const made = continuity(app('interrupt'), deps)
      expect(await made.run()).toMatchObject([{ outcome: 'interrupted', reason: CUT_OFF }])
      expect(state.kept).toMatchObject([{ state: 'busy', queue: record.queue, paused: true }])
      state.run = 'none'
      expect(await made.resume(PROJECT)).toMatchObject([{ outcome: 'continued' }])
      expect(state.given[0]).toEqual(RESTARTED)
    })
  }

  it('a queue that waits, and a Run cut off that waits for a person: it waits on, and is back after the Discard', async () => {
    writeRecords([WAITING])
    const { state, deps } = pause(false)
    state.run = 'cut-off'
    const made = continuity(app('interrupt'), deps)
    expect(await made.run()).toMatchObject([{ outcome: 'interrupted', reason: CUT_OFF }])
    expect(await made.resume(PROJECT)).toMatchObject([{ outcome: 'interrupted', reason: CUT_OFF }])
    expect(state.opened).toBe(0)
    state.run = 'none'
    await made.resume(PROJECT)
    expect(state.given).toEqual(['held queue: next', expect.stringMatching(/; the queue is back, held$/u)])
  })

  it('a Run cut off does not hold a Session Node', async () => {
    savedNode()
    writeRecords([RECORD])
    writeTranscript([said('go on', 3)])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    const { state, deps } = pause()
    const made = continuity(h, deps)
    await made.run()
    state.paused = false
    state.run = 'cut-off'
    expect(await made.resume(PROJECT)).toMatchObject([{ kind: 'session-node', outcome: 'continued' }])
  })

  it('a Run that comes to own the Orchestrator at a start after the lift: the turn is reported as left to it, its queue waits', async () => {
    writeRecords([{ ...ORCH, queue: { items: [item('next')], held: false }, paused: true }])
    writeTranscript([said('go on', 3)])
    const { state, deps } = pause(false)
    state.run = 'owns'
    const made = continuity(app('interrupt'), deps)
    expect(await made.run()).toMatchObject([{ outcome: 'interrupted', reason: TOOK }])
    expect(state.kept.at(-1)).toMatchObject({ state: 'idle', queue: { items: [{ text: 'next' }], held: true } })
  })

  it('the Orchestrator does not open at the start: the queue that waited beside its turn waits on, the turn’s own behind it', async () => {
    const cases: [texts: string[], records: LiveSession[]][] = [
      [['next', 'mine'], [WAITING, { ...ORCH, queue: { items: [item('mine')], held: false } }]],
      [['next'], [{ ...ORCH, queue: { items: [item('next')], held: false }, paused: true }]],
    ]
    for (const [texts, records] of cases) {
      writeRecords(records)
      writeTranscript([said('go on', 3)])
      const { state, deps } = pause(false)
      let opens = false
      const made = continuity(app('interrupt'), { ...deps, orchestrator: () => (opens ? deps.orchestrator() : Promise.reject(new Error('it does not open'))) })
      expect(await made.run()).toMatchObject([{ outcome: 'skipped', reason: 'it does not open' }])
      expect(state.kept.at(-1)).toMatchObject({ nodeId: 'orch', state: 'idle', queue: { items: texts.map((text) => ({ text })), held: true } })
      opens = true
      await made.resume(PROJECT)
      expect(state.given).toEqual([`held queue: ${texts.join(', ')}`, expect.stringMatching(/; the queue is back, held$/u)])
      expect(made.heldProjects()).toEqual([])
    }
  })

  it('a continuation of the Orchestrator that fails or is refused at the lift leaves its queue waiting; the next occasion gives it back, held, and no message', async () => {
    // Held by this start, or by one before it.
    for (const [refusal, before] of [['throws', {}], ['throws', { paused: true as const }], ['runs elsewhere', {}]] as const) {
      writeRecords([{ ...ORCH, queue: { items: [item('next')], held: false }, ...before }])
      writeTranscript([said('go on', 3)])
      const { state, deps } = pause()
      let fails = true
      let opens = 0
      const made = continuity(app('interrupt'), {
        ...deps,
        previous: () => Promise.resolve(fails && refusal === 'runs elsewhere' ? { pid: 77, orphan: false } : null),
        orchestrator: () => {
          opens += 1
          return fails && refusal === 'throws' ? Promise.reject(new Error('it does not open')) : deps.orchestrator()
        },
      })
      await made.run()
      state.paused = false
      expect(await made.resume(PROJECT)).toMatchObject([{ reason: refusal === 'throws' ? 'it does not open' : 'it runs in another program (pid 77)' }])
      expect(state.given).toEqual([])
      // Not opened a second time at the same lift.
      expect(opens).toBe(refusal === 'throws' ? 1 : 0)
      expect(state.released).toEqual([])
      expect(state.kept.at(-1)).toMatchObject({ state: 'idle', queue: { items: [{ text: 'next' }], held: true } })
      fails = false
      await made.resume(PROJECT)
      expect(state.given, refusal).toEqual(['held queue: next', expect.stringMatching(/; the queue is back, held$/u)])
      expect(state.released).toEqual(['orch'])
    }
  })

  it('the continuation fails at the lift (its worktree is gone): the chip says that, not "the Project is paused"', async () => {
    savedNode()
    writeRecords([RECORD])
    writeTranscript([said('go on', 3)])
    const h = app('interrupt', [{ sessionId: SDK, cwd: join(repo, 'gone') }])
    const { state, deps } = pause()
    const made = continuity(h, { ...deps, node: () => Promise.reject(new Error('its folder is gone')) })
    await made.run()
    expect(viewOf(h)).toMatchObject({ restart: { reason: PAUSED } })
    state.paused = false
    expect(await made.resume(PROJECT)).toMatchObject([{ outcome: 'skipped', reason: 'its folder is gone' }])
    expect(viewOf(h)).toMatchObject({ restart: { reason: 'its folder is gone' } })
  })

  it('a start refused at the lift: its record waits for Continue as at the start, for no pause any more, and does not count (worfy-polish ticket 332)', async () => {
    savedNode()
    const orch: LiveSession = { ...RECORD, nodeId: 'orch', kind: 'orchestrator' }
    writeRecords([RECORD, orch])
    writeTranscript([said('go on', 3)])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    const { state, deps } = pause()
    const made = continuity(h, {
      ...deps,
      hold: (projectId, record) => h.live.hold(projectId, record),
      release: (projectId, nodeId) => h.live.release(projectId, nodeId),
      node: () => Promise.reject(new Error('its folder is gone')),
      orchestrator: () => Promise.reject(new Error('it does not open')),
    })
    const file = async () => {
      await h.live.settled()
      return (JSON.parse(readFileSync(join(dataDir, LIVE_SESSIONS_FILE), 'utf8')) as { sessions: LiveSession[] }).sessions
    }
    await made.run()
    expect(await file()).toEqual([{ ...RECORD, paused: true }, { ...orch, paused: true }])
    state.paused = false
    await made.resume(PROJECT)
    expect(await file()).toEqual([RECORD, orch])
  })

  for (const [name, change] of [
    ['removed', { op: 'remove', id: NODE }],
    ['archived', { op: 'archive', batch: 'b-1', nodes: [{ id: NODE, rule: 'idle' }] }],
  ] as const) {
    it(`a Node with the chip is ${name} during the pause: the lift goes on with the other Sessions of the Project, and its record goes (worfy-polish ticket 332)`, async () => {
      const two = `${SDK.slice(0, -1)}e`
      const ids = [NODE, 'node-two']
      writeFileSync(join(dataDir, 'layout.json'), JSON.stringify({ nodes: ids.map((id, at) => ({ id, kind: 'session', x: at * 400, y: 0, w: 340, h: 220, data: { origin: 'worfy', vendor: 'claude', sessionId: id === NODE ? SDK : two } })) }))
      const idle: LiveSession = { ...RECORD, state: 'idle', queue: { items: [item('next')], held: true } }
      writeRecords([idle, { ...idle, nodeId: 'node-two', vendorSessionId: two }])
      const h = app('interrupt', [SDK, two].map((sessionId) => ({ sessionId, cwd: repo })))
      const { state, deps } = pause()
      const made = continuity(h, { ...deps, untouched: (_projectId, nodeId) => h.sessions.keepsRestart(nodeId ?? ''), hold: (projectId, record) => h.live.hold(projectId, record), release: (projectId, nodeId) => h.live.release(projectId, nodeId) })
      await made.run()
      h.layout.apply(PROJECT, change as Parameters<LayoutStore['apply']>[1])
      state.paused = false
      expect(await made.resume(PROJECT)).toMatchObject([{ nodeId: NODE, outcome: 'skipped' }, { nodeId: 'node-two', outcome: 'continued' }])
      await h.live.settled()
      expect((JSON.parse(readFileSync(join(dataDir, LIVE_SESSIONS_FILE), 'utf8')) as { sessions: LiveSession[] }).sessions.map(({ nodeId }) => nodeId)).toEqual(['node-two'])
    })
  }

  it('the person went on in a terminal during the pause: the lift sends no word of the turn cut off, and an Orchestrator gets its queue back at once, held (worfy-polish ticket 332)', async () => {
    savedNode()
    const queued = { items: [item('next')], held: false }
    writeRecords([{ ...RECORD, queue: queued }, { ...ORCH, queue: queued }])
    writeTranscript([said('ship it', 3)])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    const { state, deps } = pause()
    const made = continuity(h, deps)
    await made.run()
    writeTranscript([said('ship it', 3), said('Never mind', 1)])
    state.paused = false
    const reason = 'it has worked since, started by hand'
    expect(await made.resume(PROJECT)).toMatchObject([{ nodeId: NODE, outcome: 'interrupted', reason }, { nodeId: 'orch', outcome: 'interrupted', reason }])
    expect(h.requests).toEqual([])
    expect(viewOf(h)).toMatchObject({ restart: { reason } })
    expect(state.given).toEqual(['held queue: next', expect.stringMatching(/; the queue is back, held$/u)])
    expect(made.heldProjects()).toEqual([])
  })

  it.each([[['next']], [[]]])('the Node was started by hand on the pause, its queue (%j) given to it: its record is not held beside it (worfy-polish ticket 332)', async (texts: string[]) => {
    savedNode()
    writeRecords([{ ...RECORD, queue: { items: texts.map(item), held: false } }])
    writeTranscript([said('go on', 3)])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    const session = await h.sessions.started(PROJECT, NODE)
    const { deps } = pause()
    const made = continuity(h, { ...deps, hold: (projectId, record) => h.live.hold(projectId, record), release: (projectId, nodeId) => h.live.release(projectId, nodeId) })
    await made.run()
    expect(session.queued().items.map(({ text }) => text)).toEqual(texts)
    session.removeQueued(session.queued().items[0]?.id ?? '')
    await h.live.settled()
    expect(JSON.parse(readFileSync(join(dataDir, LIVE_SESSIONS_FILE), 'utf8'))).toMatchObject({ sessions: [] })
  })

  it('the pause is read when the Session would start: pressed while the previous process is waited for, it holds the Session', async () => {
    savedNode()
    writeRecords([RECORD])
    writeTranscript([said('go on', 3)])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    const { state, deps } = pause(false)
    let exit: (gone: boolean) => void = () => undefined
    const exited = vi.fn<ContinuityDeps['exited']>(() => new Promise<boolean>((done) => (exit = done)))
    const running = continuity(h, { ...deps, previous: () => Promise.resolve({ pid: 4242, orphan: true }), exited }).run()
    await vi.waitFor(() => expect(exited).toHaveBeenCalledTimes(1), UNTIL)
    state.paused = true
    exit(true)
    expect(await running).toMatchObject([{ outcome: 'interrupted', reason: PAUSED }])
    expect(h.requests).toEqual([])
  })

  it('the pause does not turn into age: cut off a minute before the start, lifted two hours later, the Session goes on; what the rules refused at the start stays refused', async () => {
    savedNode()
    writeRecords([RECORD])
    writeTranscript([said('go on', 62)])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    const { state, deps } = pause()
    let now = Date.now()
    const noted: number[] = []
    const made = continuity(h, { ...deps, now: () => now, noteContinued: (_nodeId, at) => noted.push(at ?? 0) })
    await made.run()
    now += 120 * MINUTE
    state.paused = false
    expect(await made.resume(PROJECT)).toMatchObject([{ outcome: 'continued' }])
    // Counted against the cap when it went on, not when worfy started.
    expect(noted).toEqual([now])

    writeRecords([{ ...RECORD, lastEventAt: Date.now() - 61 * MINUTE }])
    const old = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    const second = pause()
    const refused = continuity(old, second.deps)
    expect(await refused.run()).toMatchObject([{ outcome: 'interrupted', reason: 'it was cut off more than an hour before worfy started again' }])
    expect(refused.heldProjects()).toEqual([])
    second.state.paused = false
    expect(await refused.resume(PROJECT)).toEqual([])
    expect(old.requests).toEqual([])
  })

  it('a previous process that will not go keeps the Session from the lift too, and the chip says why', async () => {
    savedNode()
    writeRecords([RECORD])
    writeTranscript([said('go on', 3)])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    const { state, deps } = pause()
    const made = continuity(h, { ...deps, previous: () => Promise.resolve({ pid: 77, orphan: false }) })
    await made.run()
    state.paused = false
    expect(await made.resume(PROJECT)).toMatchObject([{ outcome: 'interrupted', reason: 'it runs in another program (pid 77)' }])
    expect(h.requests).toEqual([])
    expect(viewOf(h)).toMatchObject({ restart: { reason: 'it runs in another program (pid 77)' } })
  })

  it('paused again during the lift: what has not started stays held', async () => {
    writeFileSync(
      join(dataDir, 'layout.json'),
      JSON.stringify({ nodes: [NODE, 'node-two'].map((id, index) => ({ id, kind: 'session', x: index * 400, y: 0, w: 340, h: 220, data: { origin: 'worfy', vendor: 'claude', sessionId: index === 0 ? SDK : `${SDK}2` } })) }),
    )
    writeRecords([RECORD, { ...RECORD, nodeId: 'node-two', vendorSessionId: `${SDK}2` }])
    writeTranscript([said('go on', 3)])
    writeFileSync(transcriptFile(`${SDK}2`), `${said('go on', 3)}\n`)
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }, { sessionId: `${SDK}2`, cwd: repo }])
    const { state, deps } = pause()
    const made = continuity(h, {
      ...deps,
      node: async (projectId, nodeId, sessionId) => {
        const session = await h.sessions.started(projectId, nodeId, sessionId)
        state.paused = true
        return session
      },
    })
    await made.run()
    state.paused = false
    expect(await made.resume(PROJECT)).toMatchObject([
      { nodeId: NODE, outcome: 'continued' },
      { nodeId: 'node-two', outcome: 'interrupted', reason: PAUSED },
    ])
    expect(h.requests).toEqual([{ resume: SDK }])
    expect(made.heldProjects()).toEqual([PROJECT])
    expect(state.released).toEqual([NODE])
    expect(state.kept.map((record) => record.nodeId)).toEqual([NODE, 'node-two', 'node-two'])
    state.paused = false
    expect(await made.resume(PROJECT)).toMatchObject([{ nodeId: 'node-two', outcome: 'continued' }])
    expect(state.released).toEqual([NODE, 'node-two'])
  })

  it('two starts on the pause over one file: what the first left held, the second holds and the lift continues, once', async () => {
    savedNode()
    const old: LiveSession = { ...RECORD, queue: { items: [{ text: 'the docs', files: [], images: [] }], held: false } }
    writeRecords([old])
    writeTranscript([said('go on', 3)])
    const onFile = async (h: App): Promise<LiveSession[]> => {
      await h.live.settled()
      return (JSON.parse(readFileSync(join(dataDir, LIVE_SESSIONS_FILE), 'utf8')) as { sessions: LiveSession[] }).sessions
    }
    const starts = (h: App, state: ReturnType<typeof pause>, now: () => number) =>
      continuity(h, { ...state.deps, now, hold: (projectId, record) => h.live.hold(projectId, record), release: (projectId, nodeId) => h.live.release(projectId, nodeId) })
    const later = (): number => Date.now() + 120 * MINUTE

    const first = app('turn', [{ sessionId: SDK, cwd: repo }])
    await starts(first, pause(), Date.now).run()
    expect(await onFile(first)).toEqual([{ ...old, paused: true }])
    await closeApps()

    const second = app('turn', [{ sessionId: SDK, cwd: repo }])
    const paused = pause()
    const made = starts(second, paused, later)
    expect(await made.run()).toMatchObject([{ outcome: 'interrupted', reason: PAUSED }])
    expect(await onFile(second)).toEqual([{ ...old, paused: true }])
    paused.state.paused = false
    expect(await made.resume(PROJECT)).toMatchObject([{ outcome: 'continued' }])
    await vi.waitFor(() => expect(prompts(second)[0]).toMatch(/^worfy restarted at/u), UNTIL)
    expect(second.requests).toEqual([{ resume: SDK }])
    for (const kept of await onFile(second)) expect(kept).not.toHaveProperty('paused')
  })

  it('a second restart during the pause: the held record is kept, its age at the first start counts; the lift gives it up once the Session goes on', async () => {
    savedNode()
    writeRecords([RECORD])
    writeTranscript([said('go on', 301)])
    const h = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    const first = pause()
    const kept: LiveSession[] = []
    const released: string[] = []
    const made = continuity(h, { ...first.deps, hold: (_projectId, record) => void kept.push(record), release: (_projectId, nodeId) => void released.push(nodeId) })
    await made.run()
    expect(kept).toEqual([RECORD])
    expect(released).toEqual([])

    // The next start, hours later: the file holds the record as LiveSessions.hold wrote it.
    writeRecords([{ ...RECORD, lastEventAt: Date.now() - 300 * MINUTE, paused: true }])
    const again = app('interrupt', [{ sessionId: SDK, cwd: repo }])
    const second = pause()
    const next = continuity(again, { ...second.deps, release: (_projectId, nodeId) => void released.push(nodeId) })
    expect(await next.run()).toMatchObject([{ outcome: 'interrupted', reason: PAUSED }])
    second.state.paused = false
    expect(await next.resume(PROJECT)).toMatchObject([{ outcome: 'continued' }])
    expect(again.requests).toEqual([{ resume: SDK }])
    expect(released).toEqual([NODE])
  })
})

describe('on a loaded machine', () => {
  it('the test folder is removed only after the record of live Sessions has ended its writes', async () => {
    // Load holds a write of the record off the main thread; here its mkdir waits 100 ms. Removed while the write was
    // under way, the folder lost the race either way: in the gate the temporary file came in the middle of the removal
    // (ENOTEMPTY); here the write comes after it, and the folder is back.
    let writing = false
    const slow: LiveSessionsFs = {
      mkdir: async (dir) => {
        writing = true
        await new Promise((resolve) => setTimeout(resolve, 100))
        return mkdirAsync(dir, { recursive: true })
      },
      writeFile: (file, text) => writeFileAsync(file, text),
      rename: (from, to) => renameAsync(from, to),
      rm: (file) => rmAsync(file, { force: true }),
    }
    const h = app('interrupt', [], slow)
    const created = h.sessions.create(PROJECT)
    h.registry.get(created.sessionId).send('build the feature')
    await vi.waitFor(() => expect(writing).toBe(true), UNTIL)
    await closeApps()
    removeTestTree(scratch)
    await h.live.settled()
    expect(existsSync(scratch)).toBe(false)
  })
})

describe('a Codex Session (fake app-server)', () => {
  const RUNTIME: CodexRuntime = { packaged: false, resourcesPath: '/Resources', platform: process.platform, arch: process.arch }

  it('goes on through thread/resume and one message', async () => {
    const log = join(scratch, 'codex.log')
    const codex = codexSessions(() =>
      Promise.resolve({
        runtime: RUNTIME,
        appPath: REPO,
        clientVersion: '9.9.9',
        env: { ...process.env, WORFY_CODEX_SCRIPT: 'resume', WORFY_CODEX_LOG: log },
        spawnProcess: (_file: string, args: readonly string[], options: SpawnOptions): ChildProcess => {
          const child = spawn(scriptNode(), [...args], options)
          children.push(child)
          return child
        },
        log: () => undefined,
      }),
    )
    const claude = claudeSessions(fakeQueryFactory({ scriptsDir, script: 'turn' }), { model: () => null, effort: () => null })
    const registry = new SessionRegistry({ sessionsOf: (vendor) => (vendor === 'codex' ? codex : claude), partsOf: () => STATIC_CLAUDE_PARTS })
    registries.push(registry)
    savedNode({ origin: 'worfy', vendor: 'codex', sessionId: 'thr_fake_1' })
    writeRecords([{ ...RECORD, vendor: 'codex', vendorSessionId: 'thr_fake_1' }])
    const broadcast: AgentEventEnvelope[] = []
    const sessions = new NodeSessions({
      layout: new LayoutStore((projectId) => join(scratch, 'data', projectId), { delayMs: 0 }),
      projectPath: () => repo,
      registry,
      settings: { read: () => undefined, write: () => undefined, remove: () => undefined },
      claude: () => Promise.resolve({ live: [], history: [] }),
      vendorSessions: () => Promise.resolve({ live: [], history: [{ sessionId: 'thr_fake_1', cwd: repo }] }),
      isDirectory: () => Promise.resolve(true),
      broadcast: (sessionId, event) => broadcast.push({ sessionId, event }),
      publish: () => undefined,
    })
    const live = { before: () => parseLiveSessions(readFileSync(join(dataDir, LIVE_SESSIONS_FILE), 'utf8'), (line) => expect.fail(line)), decided: () => undefined, worked: () => false, release: () => undefined, noteContinued: () => undefined }
    const h = { sessions, live } as unknown as App
    // What Codex's history gives of the thread: the person's message of the cut-off turn.
    const transcript = () => Promise.resolve({ entries: parseTranscriptLines([said('write the tests', 2)]), subagents: [] })
    expect(await continuity(h, { transcript }).run()).toMatchObject([{ outcome: 'continued' }])
    const sent = (method: string): string[] => (readFileSync(log, 'utf8').split('\n') as string[]).filter((line) => line.includes(`"method":"${method}"`))
    await vi.waitFor(() => expect(sent('turn/start')).toHaveLength(1), { timeout: ms(15_000), interval: 20 })
    expect(sent('thread/resume')).toEqual([expect.stringContaining('"threadId":"thr_fake_1"')])
    expect(sent('thread/start')).toEqual([])
    expect(sent('turn/start')[0]).toContain('worfy restarted at')
  })
})
