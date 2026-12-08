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
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { SessionRegistry, STATIC_CLAUDE_PARTS } from '../../src/main/agent/session'
import { ClaudeHomeRegistry, projectDirName } from '../../src/main/claude-home/registry'
import { TranscriptSearch } from '../../src/main/claude-home/search'
import { claudeSessions } from '../../src/main/vendors/claude/session'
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
// The agent environment the Sessions get: the login shell's, here a stand-in that names the fixture folders.
vi.mock('../../src/main/agent/env', async (original) => ({ ...(await original<object>()), agentEnv: () => Promise.resolve({ env: stand.agent, from: 'login-shell', error: null }) }))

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
