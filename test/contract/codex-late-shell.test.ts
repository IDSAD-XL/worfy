// A login shell that did not answer when worfy first asked it (worfy-polish ticket 586): CODEX_HOME and CLAUDE_CONFIG_DIR
// are set in .zshrc alone, so the agent looks in the folder of the home, and has no conversation of the Orchestrator there.
// That conversation is not gone: the Node keeps it, the message fails with the reason, and after a restart of worfy the
// conversation goes on. The whole way is the app's: its Orchestrators, codexEnv and the drivers, over the fake app-server and
// the fake agent; only the answer of the shell and the registry's processes are stand-ins.
//
// The run is not a test run for the folders: WORFY_CLAUDE_HOME is unset, and HOME (USERPROFILE on Windows) and the data
// folder are of the test, so nothing reads the real ~/.codex or ~/.claude.
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { SessionRegistry, STATIC_CLAUDE_PARTS } from '../../src/main/agent/session'
import { hasExited } from '../../src/main/agent/session/process'
import { projectDirName } from '../../src/main/claude-home/registry'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import { codexSessions } from '../../src/main/vendors/codex/session'
import { DEFAULT_ACTION_TEMPLATES } from '../../src/shared/projects/action-templates'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))
vi.mock('../../src/main/harness/bundled', () => ({ bundledHarnessDir: () => join(import.meta.dirname, '..', '..', 'harness'), bundledHarnessVersion: () => undefined }))
const stand = vi.hoisted(() => ({ registry: null as unknown, shell: {} as Record<string, string>, from: 'fallback' as 'login-shell' | 'fallback' }))
vi.mock('../../src/main/agent/app-registry', async (original) => ({ ...(await original<object>()), sharedRegistry: () => stand.registry }))
vi.mock('../../src/main/agent/env', async (original) => ({ ...(await original<object>()), agentEnv: () => Promise.resolve({ env: stand.shell, from: stand.from, error: null }) }))

const REPO = join(import.meta.dirname, '..', '..')
const PROJECT = 'example-00000586'
/** The thread test/fixtures/codex-scripts/resume.jsonl answers with. */
const THREAD = 'thr_fake_1'
const CLAUDE_SESSION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const WAIT = { timeout: ms(10_000), interval: 20 }

let base: string
let log: string
let children: ChildProcess[]
/** The conversations Claude Code was asked to go on with; undefined: a new one. */
let claudeResumes: (string | undefined)[]

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-late-shell-')))
  log = join(base, 'codex.log')
  children = []
  claudeResumes = []
  const home = join(base, 'home')
  for (const folder of [join(base, 'repo'), join(base, 'data', PROJECT), join(home, '.codex'), join(home, '.claude'), join(base, 'codex-work', 'threads'), join(base, 'claude-work')]) mkdirSync(folder, { recursive: true })
  writeFileSync(join(base, 'data', 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'repo', path: join(base, 'repo') }], activeId: PROJECT }))
  // The conversations are in the folders of the shell.
  const transcripts = join(base, 'claude-work', 'projects', projectDirName(join(base, 'repo')))
  mkdirSync(transcripts, { recursive: true })
  writeFileSync(join(transcripts, `${CLAUDE_SESSION}.jsonl`), `${JSON.stringify({ type: 'user', cwd: join(base, 'repo'), sessionId: CLAUDE_SESSION, isSidechain: false, message: { role: 'user', content: 'hello' } })}\n`)
  writeFileSync(join(base, 'codex-work', 'threads', `${THREAD}.json`), '{}')
  vi.stubEnv('WORFY_CLAUDE_HOME', undefined)
  vi.stubEnv('CODEX_HOME', undefined)
  vi.stubEnv('HOME', home)
  vi.stubEnv('USERPROFILE', home)
  vi.stubEnv('WORFY_DATA_DIR', join(base, 'data'))
  vi.stubEnv('WORFY_HARNESS_HOME', join(base, 'harness-home'))
  vi.stubEnv('WORFY_AGENT', 'fake')
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(async () => {
  ;(stand.registry as SessionRegistry).closeAll()
  for (const child of children) {
    if (child.pid === undefined || hasExited(child)) continue
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
    child.kill('SIGKILL')
    await exited
  }
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  removeTestTree(base)
})

const shellAnswers = (): void => {
  stand.from = 'login-shell'
  stand.shell = { CODEX_HOME: join(base, 'codex-work'), CLAUDE_CONFIG_DIR: join(base, 'claude-work') }
}

/** worfy started (again), with the Codex folder it takes now. */
async function worfy() {
  vi.resetModules()
  const { codexEnv, olderCodexThreads } = await import('../../src/main/storage/vendor-homes')
  const { agentEnv } = await import('../../src/main/agent/env')
  const codex = codexSessions(async () => {
    const env = await codexEnv()
    return {
      runtime: { packaged: false, resourcesPath: '/Resources', platform: process.platform, arch: process.arch },
      appPath: REPO,
      clientVersion: '9.9.9',
      // The fake keeps its threads in WORFY_CODEX_HOME, as Codex does in CODEX_HOME.
      env: { ...env, WORFY_CODEX_SCRIPT: 'resume', WORFY_CODEX_LOG: log, WORFY_CODEX_HOME: env.CODEX_HOME ?? join(base, 'home', '.codex') },
      spawnProcess: (_file: string, args: readonly string[], options: SpawnOptions): ChildProcess => {
        const child = spawn(scriptNode(), [...args], options)
        children.push(child)
        return child
      },
      log: () => undefined,
    }
  })
  const fake = fakeQueryFactory({ scriptsDir: join(REPO, 'test', 'fixtures', 'agent-scripts'), script: 'orchestrator' })
  const claude = claudeSessions(
    async (request) => {
      claudeResumes.push(request.resume)
      // Claude Code finds the conversation in CLAUDE_CONFIG_DIR alone.
      if (request.resume !== undefined && (await agentEnv()).env.CLAUDE_CONFIG_DIR === undefined) throw new Error(`No conversation found with session ID: ${request.resume}`)
      return fake(request)
    },
    { model: () => null, effort: () => null },
  )
  const registry = new SessionRegistry({ sessionsOf: (vendor) => (vendor === 'codex' ? codex : claude), partsOf: () => STATIC_CLAUDE_PARTS })
  stand.registry = registry
  const { sharedOrchestrators } = await import('../../src/main/agent/app-orchestrators')
  const { layoutStore } = await import('../../src/main/layout/store')
  const orchestrators = sharedOrchestrators()
  const saved = () => layoutStore().get(PROJECT).layout.nodes.find((node) => node.kind === 'orchestrator')
  return { registry, orchestrators, olderCodexThreads, layout: layoutStore(), saved, view: () => orchestrators.view(saved()!.id) }
}

/** The methods Codex was asked, of the conversation alone. */
const threadCalls = (): string[] =>
  readFileSync(log, 'utf8')
    .split('\n')
    .flatMap((line) => /"method":"(thread\/(?:start|resume))"/.exec(line)?.[1] ?? [])

it.each([
  ['codex', THREAD, 'The login shell did not answer when worfy first asked it, so Codex looked in'],
  ['claude', CLAUDE_SESSION, 'The login shell did not answer, so Claude Code may have looked in another folder'],
] as const)('the Orchestrator on %s keeps its conversation, says why it was not found, and goes on with it after a restart', async (vendor, conversation, reason) => {
  stand.from = 'fallback'
  stand.shell = {}
  writeFileSync(join(base, 'data', PROJECT, 'settings.json'), JSON.stringify({ actionTemplates: DEFAULT_ACTION_TEMPLATES, defaultVendor: vendor }))
  const late = await worfy()
  late.layout.apply(PROJECT, { op: 'create', node: { kind: 'orchestrator', x: 40, y: 40, w: 360, h: 200, locked: true, data: { sessionId: conversation, costUsd: 1, vendor } } })
  await late.orchestrators.open(PROJECT)
  await vi.waitFor(() => expect(late.view()?.state).toBe('error'), WAIT)
  expect(late.view()?.error).toContain(`The saved conversation (${conversation}) was not found, and worfy keeps it. ${reason}`)
  expect(late.view()?.error).toContain('Start worfy again')
  expect(late.saved()?.data).toMatchObject({ sessionId: conversation, costUsd: 1 })

  if (vendor === 'codex') {
    // The shell answers a later read, and Codex still runs in the first folder: the next message fails the same way.
    shellAnswers()
    late.registry.get(late.view()!.sessionId!).send('go on')
    await vi.waitFor(() => expect(threadCalls()).toHaveLength(2), WAIT)
    await vi.waitFor(() => expect(late.view()?.state).toBe('error'), WAIT)
    expect(late.view()?.error).toContain(reason)
    expect(late.saved()?.data).toMatchObject({ sessionId: conversation, costUsd: 1 })
    expect(threadCalls()).toEqual(['thread/resume', 'thread/resume'])
    // Resume and the empty transcript say the same.
    expect(await late.olderCodexThreads()).toContain(reason)
  }
  late.layout.flushAll()
  late.registry.closeAll()

  shellAnswers()
  const again = await worfy()
  await again.orchestrators.open(PROJECT)
  await vi.waitFor(() => expect(again.view()?.state).toBe('idle'), WAIT)
  expect(again.view()?.error).toBeNull()
  expect(again.saved()?.data).toMatchObject({ sessionId: conversation })
  if (vendor === 'codex') expect(threadCalls()).toEqual(['thread/resume', 'thread/resume', 'thread/resume'])
  else expect(claudeResumes).toEqual([conversation, conversation])
})
