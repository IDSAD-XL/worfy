// A second Claude Code account kept through CLAUDE_CONFIG_DIR in the login shell (worfy-polish ticket 234): the Sessions
// worfy starts get that environment (src/main/agent/env.ts, agentEnv), and Claude Code keeps their transcripts and
// `sessions/<pid>.json` in that folder. Every reader of the app asks the list of folders
// (src/main/storage/vendor-homes.ts) and reads each: the Orchestrator keeps its saved Session after a restart, the
// Masking keeps the table of a Session whose transcript is there, the rule of Resume sees the live process there, and
// the Canvas and the search find the Session. Codex likewise with CODEX_HOME.
//
// The run is not a test run for the list: WORFY_CLAUDE_HOME is unset, HOME (USERPROFILE on Windows) is a folder of the
// test, so `~/.claude` is an empty folder of the test, and the agent environment is a stand-in that names the fixture
// folder. Nothing reads the real ~/.claude or ~/.codex of the machine, and no login shell runs.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { SessionRegistry, STATIC_CLAUDE_PARTS } from '../../src/main/agent/session'
import { ClaudeHomeRegistry, projectDirName } from '../../src/main/claude-home/registry'
import { TranscriptSearch } from '../../src/main/claude-home/search'
import { readRunTranscripts } from '../../src/main/flight-recorder/transcripts'
import { otherProjectsUsage, readOtherProjectsUsage } from '../../src/main/usage/other-projects'
import { TranscriptIndex } from '../../src/main/usage/transcript-index/index'
import { startIndex } from '../../src/main/usage/transcript-index/start'
import type { Watch } from '../../src/main/usage/transcript-index/watch'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import { claudePart, filesOn, listDir, readProjectTranscripts, TranscriptCache, type ProjectTranscriptsInput } from '../../src/main/work-track/transcripts'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))

// The Harness copy of this build is harness/ itself: the Claude driver's check of its hooks reads it on the fake agent.
vi.mock('../../src/main/harness/bundled', () => ({ bundledHarnessDir: () => join(import.meta.dirname, '..', '..', 'harness'), bundledHarnessVersion: () => undefined }))

const stand = vi.hoisted(() => ({ registry: null as unknown, agent: {} as Record<string, string>, from: 'login-shell' as 'login-shell' | 'fallback' }))
vi.mock('../../src/main/agent/app-registry', async (original) => ({ ...(await original<object>()), sharedRegistry: () => stand.registry }))
// The agent environment the Sessions get: the login shell's, here a stand-in that names the fixture folders.
vi.mock('../../src/main/agent/env', async (original) => ({ ...(await original<object>()), agentEnv: () => Promise.resolve({ env: stand.agent, from: stand.from, error: stand.from === 'fallback' ? 'the login shell did not answer' : null }) }))

const REPO = join(import.meta.dirname, '..', '..')
const PROJECT = 'example-00000234'
/** The Orchestrator's saved Session: a transcript in the CLAUDE_CONFIG_DIR folder, no process. */
const ORCHESTRATOR = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
/** A Session that runs in a terminal under that folder: a transcript and its `sessions/<pid>.json`. */
const LIVE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
/** A Codex thread whose rollout lies in CODEX_HOME of the agent environment. */
const THREAD = '019a0000-0000-7000-8000-000000000234'

let scratch: string
let repo: string
let configDir: string
let codexHome: string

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
    { type: 'user', cwd: repo, sessionId, isSidechain: false, timestamp: '2026-12-08T10:00:00.000Z', message: { role: 'user', content: text } },
    { type: 'assistant', cwd: repo, sessionId, isSidechain: false, timestamp: '2026-12-08T10:00:01.000Z', message: { model: 'claude-sonnet-5', role: 'assistant', content: [{ type: 'text', text: 'Done.' }] } },
  ]
    .map((record) => `${JSON.stringify(record)}\n`)
    .join('')

beforeAll(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-claude-config-dir-')))
  repo = join(scratch, 'repo')
  const data = join(scratch, 'data')
  const home = join(scratch, 'home')
  configDir = join(scratch, 'claude-work')
  codexHome = join(scratch, 'codex-work')
  mkdirSync(repo)
  mkdirSync(join(home, '.claude'), { recursive: true })
  mkdirSync(join(data, PROJECT), { recursive: true })
  writeFileSync(join(data, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'repo', path: repo }], activeId: PROJECT }))
  // The Claude Code folder of the second account: two transcripts and the registry file of a running process.
  const dir = join(configDir, 'projects', projectDirName(repo))
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${ORCHESTRATOR}.jsonl`), line(ORCHESTRATOR, 'Plan the quokka migration'))
  writeFileSync(join(dir, `${LIVE}.jsonl`), line(LIVE, 'Rename the wombat module'))
  mkdirSync(join(configDir, 'sessions'))
  writeFileSync(join(configDir, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: LIVE, cwd: repo, status: 'idle', entrypoint: 'cli' }))
  // Codex of that account: one rollout.
  mkdirSync(join(codexHome, 'sessions', '2026', '12', '08'), { recursive: true })
  writeFileSync(join(codexHome, 'sessions', '2026', '12', '08', `rollout-2026-12-08T10-00-00-${THREAD}.jsonl`), '{}\n')

  vi.stubEnv('WORFY_CLAUDE_HOME', undefined)
  vi.stubEnv('HOME', home)
  vi.stubEnv('USERPROFILE', home)
  vi.stubEnv('CODEX_HOME', undefined)
  vi.stubEnv('WORFY_DATA_DIR', data)
  vi.stubEnv('WORFY_HARNESS_HOME', join(scratch, 'harness-home'))
  vi.stubEnv('WORFY_AGENT', 'fake')
  stand.agent = { PATH: process.env.PATH ?? '', HOME: home, CLAUDE_CONFIG_DIR: configDir, CODEX_HOME: codexHome }
  const fake = fakeQueryFactory({ scriptsDir: join(REPO, 'test', 'fixtures', 'agent-scripts'), script: 'orchestrator' })
  const claude = claudeSessions((request) => fake(request), { model: () => null, effort: () => null })
  stand.registry = new SessionRegistry({ sessionsOf: () => claude, partsOf: () => STATIC_CLAUDE_PARTS })
})

afterAll(() => {
  ;(stand.registry as SessionRegistry).closeAll()
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

describe('a Claude Code folder in CLAUDE_CONFIG_DIR of the agent environment (worfy-polish ticket 234)', () => {
  it('is in the list of the Machine after ~/.claude, and CODEX_HOME is in the list of Codex', async () => {
    const { claudeHomes, codexHomes, codexThere } = await import('../../src/main/storage/vendor-homes')
    expect(await claudeHomes()).toEqual([join(scratch, 'home', '.claude'), configDir])
    expect(await codexHomes()).toEqual([join(scratch, 'home', '.codex'), codexHome])
    // ~/.codex of the test's HOME does not exist: Codex counts as there by CODEX_HOME alone.
    expect(await codexThere()).toBe(true)
  })

  it('the Orchestrator keeps its saved Session after a restart: its transcript is found there', async () => {
    const { sharedOrchestrators } = await import('../../src/main/agent/app-orchestrators')
    const { layoutStore } = await import('../../src/main/layout/store')
    layoutStore().apply(PROJECT, { op: 'create', node: { kind: 'orchestrator', x: 40, y: 40, w: 360, h: 200, locked: true, data: { sessionId: ORCHESTRATOR, costUsd: 1 } } })
    writeFileSync(join(scratch, 'data', PROJECT, 'settings.json'), JSON.stringify({}))
    const view = await sharedOrchestrators().open(PROJECT)
    // What the transcript tells: read from the CLAUDE_CONFIG_DIR folder.
    expect(view).toMatchObject({ vendor: 'claude', model: 'claude-sonnet-5', costUsd: 1 })
    const node = layoutStore().get(PROJECT).layout.nodes.find((each) => each.kind === 'orchestrator')
    expect(node?.data).toMatchObject({ sessionId: ORCHESTRATOR })
  })

  it('the Masking keeps the tables of the Sessions whose history is there, and drops one whose history is nowhere', async () => {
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

  it('the rule of Resume sees the live process there and refuses to start a second one on its transcript', async () => {
    const { knownSessions } = await import('../../src/main/agent/app-node-sessions')
    const { resumeVerdict } = await import('../../src/main/agent/resume')
    const known = await knownSessions('claude', { path: repo, local: true })
    expect(known.live.map((session) => session.sessionId)).toEqual([LIVE])
    const recorded = known.history.find((session) => session.sessionId === LIVE)
    expect(recorded).toBeDefined()
    const verdict = await resumeVerdict({ sessionId: LIVE, projectRoot: repo, live: known.live, running: [], recorded, isDirectory: async () => true })
    expect(verdict).toMatchObject({ resumable: false, reason: 'running' })
  })

  it('the Canvas lists the Sessions there and the search finds them, and nothing is written into the folder', async () => {
    const { claudeHomes } = await import('../../src/main/storage/vendor-homes')
    const before = snapshot(configDir)
    const registry = new ClaudeHomeRegistry({ homes: () => claudeHomes(), listWorktrees: async () => [] })
    const { live, history } = await registry.sessions({ path: repo, local: true })
    expect(live.map((session) => session.sessionId)).toEqual([LIVE])
    expect(history.map((session) => session.sessionId).sort()).toEqual([ORCHESTRATOR, LIVE])
    const hits = await new TranscriptSearch(registry).search({ path: repo, local: true }, 'wombat')
    expect(hits.hits.map((hit) => hit.sessionId)).toEqual([LIVE])
    expect(snapshot(configDir)).toEqual(before)
    expect(readFileSync(join(configDir, 'sessions', `${process.pid}.json`), 'utf8')).toContain(LIVE)
  })
})

/** A Session of a Run whose one response has usage and no message id. */
const RUN = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
/** A Session of another Project, its one response likewise. */
const OTHER = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const AT = '2026-12-08T10:00:01.000Z'

/** One assistant response with usage and no message id: one copy is not merged into another by id. */
const response = (sessionId: string, cwd: string): string =>
  `${JSON.stringify({ type: 'user', cwd, sessionId, isSidechain: false, timestamp: '2026-12-08T10:00:00.000Z', message: { role: 'user', content: 'Count the tokens' } })}\n${JSON.stringify({
    type: 'assistant',
    cwd,
    sessionId,
    isSidechain: false,
    timestamp: AT,
    message: { model: 'claude-sonnet-5', role: 'assistant', content: [{ type: 'text', text: 'Counted.' }], usage: { input_tokens: 10, output_tokens: 5 } },
  })}\n`

const WEEK = (): ProjectTranscriptsInput => ({ root: repo, period: { kind: 'week', start: new Date(2026, 11, 7).toISOString() }, now: '2026-12-08T12:00:00.000Z', canvas: [] })

describe('every reader reads each folder of the list, a Session of a copied folder once (worfy-polish ticket 234, round 2)', () => {
  let elsewhere: string
  beforeAll(() => {
    writeFileSync(join(configDir, 'projects', projectDirName(repo), `${RUN}.jsonl`), response(RUN, repo))
    elsewhere = join(scratch, 'elsewhere')
    mkdirSync(elsewhere)
    mkdirSync(join(configDir, 'projects', projectDirName(elsewhere)))
    writeFileSync(join(configDir, 'projects', projectDirName(elsewhere), `${OTHER}.jsonl`), response(OTHER, elsewhere))
  })

  it('Work track lists the Sessions of the second folder', async () => {
    const read = await readProjectTranscripts(WEEK(), { cache: new TranscriptCache(), platform: process.platform })
    expect(read.sessions.map((session) => session.id)).toEqual(expect.arrayContaining([ORCHESTRATOR, LIVE, RUN]))
  })

  it('the Flight Recorder reads the transcript of a Run from the second folder', async () => {
    const run = { epic: 'e', root: repo, startedAt: '2026-12-08T09:00:00.000Z', stoppedAt: '2026-12-08T11:00:00.000Z', waves: [{ number: 1, startedAt: '2026-12-08T09:00:00.000Z', finishedAt: '2026-12-08T11:00:00.000Z', tickets: ['e/01'], session: RUN }] }
    const facts = await readRunTranscripts(run)
    expect(facts.usage.map((record) => [record.session, record.input])).toEqual([[RUN, 10]])
  })

  it('the usage of other Projects is read from the second folder', async () => {
    const usage = await readOtherProjectsUsage({ root: repo, since: '2026-12-01T00:00:00.000Z' }, { cache: new TranscriptCache() })
    expect(usage.map((record) => record.session)).toEqual([OTHER])
  })

  it('the index started for the app reads the second folder', async () => {
    const index = startIndex({ homes: [join(scratch, 'home', '.claude'), configDir], folder: null }, () => undefined)
    try {
      expect(await index.sessionFiles(repo, [LIVE], process.platform)).toEqual({ [LIVE]: join(configDir, 'projects', projectDirName(repo), `${LIVE}.jsonl`) })
    } finally {
      ;(index as TranscriptIndex).close()
    }
  })

  it('the registry keeps the newest copy of a Session found in two folders', async () => {
    const DUP = 'ffffffff-ffff-4fff-8fff-ffffffffffff'
    const older = join(scratch, 'claude-older')
    const newer = join(scratch, 'claude-newer')
    for (const [home, at] of [
      [older, '2026-12-01T10:00:00.000Z'],
      [newer, '2026-12-08T11:00:00.000Z'],
    ] as const) {
      const dir = join(home, 'projects', projectDirName(repo))
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, `${DUP}.jsonl`), line(DUP, 'Copy me'))
      utimesSync(join(dir, `${DUP}.jsonl`), new Date(at), new Date(at))
    }
    const registry = new ClaudeHomeRegistry({ homes: async () => [older, newer], listWorktrees: async () => [] })
    const { history } = await registry.sessions({ path: repo, local: true })
    expect(history.map((session) => [session.sessionId, session.modifiedAt])).toEqual([[DUP, Date.parse('2026-12-08T11:00:00.000Z')]])
  })

  it('Work track and the usage of other Projects read a Session once when a folder is a copy of another', async () => {
    const copy = join(scratch, 'claude-copy')
    cpSync(configDir, copy, { recursive: true })
    const part = await claudePart(WEEK(), filesOn(new TranscriptCache()), [configDir, copy], process.platform)
    const ids = part.sessions.map((session) => session.info.id)
    expect(ids).toEqual(expect.arrayContaining([ORCHESTRATOR, LIVE, RUN]))
    expect(ids).toHaveLength(new Set(ids).size)
    const usage = await otherProjectsUsage({ root: repo, since: '2026-12-01T00:00:00.000Z' }, filesOn(new TranscriptCache()), [configDir, copy], process.platform, () => undefined)
    expect(usage.map((record) => record.session)).toEqual([OTHER])
  })

  it('the index watches each folder on its own: one without projects/ does not stop the watch of another', async () => {
    const listed: string[] = []
    const watched: string[] = []
    // fs.watch throws at once for a folder that does not exist (watch.ts): ~/.claude of the test has no projects/.
    const watch: Watch = (root) => {
      if (!existsSync(root)) throw Object.assign(new Error(`ENOENT: no such file or directory, watch '${root}'`), { code: 'ENOENT' })
      watched.push(root)
      return { close: () => undefined }
    }
    const index = new TranscriptIndex({
      homes: [join(scratch, 'home', '.claude'), configDir],
      watch,
      list: (dir) => {
        listed.push(dir)
        return listDir(dir)
      },
    })
    try {
      const projects = join(configDir, 'projects')
      expect((await index.projectTranscripts(WEEK(), process.platform)).sessions.length).toBeGreaterThan(0)
      await index.projectTranscripts(WEEK(), process.platform)
      expect(watched).toEqual([projects])
      // The watched folder is listed once, its watch tells of a change; the folder without a watch at every question.
      expect(listed.filter((dir) => dir === projects)).toHaveLength(1)
      expect(listed.filter((dir) => dir === join(scratch, 'home', '.claude', 'projects'))).toHaveLength(2)
    } finally {
      index.close()
    }
  })
})

describe('the folders of the Machine while the login shell environment could not be read (worfy-polish ticket 234, round 2)', () => {
  beforeAll(() => {
    // The capture fell back to the minimal environment: CLAUDE_CONFIG_DIR is not in it, though the Sessions keep their transcripts there.
    stand.from = 'fallback'
    stand.agent = { PATH: process.env.PATH ?? '', HOME: join(scratch, 'home') }
  })

  afterAll(() => {
    stand.from = 'login-shell'
  })

  it('the list is said to be incomplete', async () => {
    const { claudeFolderUnsure, claudeHomes, homesKnown } = await import('../../src/main/storage/vendor-homes')
    expect(await claudeHomes()).toEqual([join(scratch, 'home', '.claude')])
    expect(await homesKnown()).toBe(false)
    expect(await claudeFolderUnsure()).toContain('Start worfy again')
    expect(await claudeFolderUnsure({ WORFY_CLAUDE_HOME: '/test' })).toBeNull()
  })

  it('the Masking prunes no table, and says so without a path', async () => {
    const { pruneMaskingTables } = await import('../../src/main/agent/app-registry')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const prune = vi.fn(async () => [])
      await pruneMaskingTables({ pruneWithoutHistory: prune })
      expect(prune).not.toHaveBeenCalled()
      expect(warn).toHaveBeenCalledTimes(1)
      expect(String(warn.mock.calls[0]?.[0])).not.toContain(scratch)
    } finally {
      warn.mockRestore()
    }
  })

  it('the Orchestrator does not take a saved Session for gone: its transcript cannot be looked for in every folder', async () => {
    const { claudeTranscriptFacts } = await import('../../src/main/agent/app-orchestrators')
    const { claudeHomes } = await import('../../src/main/storage/vendor-homes')
    const facts = claudeTranscriptFacts(new ClaudeHomeRegistry({ homes: () => claudeHomes(), listWorktrees: async () => [] }))
    await expect(facts(repo, ORCHESTRATOR)).rejects.toThrow(/not all known/)
    // Nor when the shell answers while it is looked for in the folders of before.
    const late = claudeTranscriptFacts(
      new ClaudeHomeRegistry({
        homes: async () => {
          const homes = await claudeHomes()
          stand.from = 'login-shell'
          return homes
        },
        listWorktrees: async () => [],
      }),
    )
    await expect(late(repo, ORCHESTRATOR)).rejects.toThrow(/not all known/)
    // A Session that is not there while every folder is known is gone, as before.
    stand.from = 'login-shell'
    try {
      expect(await facts(repo, ORCHESTRATOR)).toBeNull()
    } finally {
      stand.from = 'fallback'
    }
  })
})
