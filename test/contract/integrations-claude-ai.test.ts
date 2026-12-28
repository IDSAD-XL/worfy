// «Add to claude.ai» (worfy-mcp-accounts ticket 03; spec, the decisions on tests, Seam 3): `integrations.addToClaudeAi`
// runs `claude mcp add --web <name> <url>` with the folder of the Project's Claude account (CLAUDE_CONFIG_DIR) and,
// when the command refuses, opens the install link of a custom connector instead. Claude Code is the stand-in
// test/fixtures/integrations/claude-mcp-web-stub.mjs, started as worfy starts a `.mjs` WORFY_CLAUDE (src/main/program.ts),
// never the real binary; the opening of a page is replaced and records what it was given. Real folders, no Electron,
// no network. The accounts are made up, on example.com.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { integrationsHandlers } from '../../src/main/ipc/integrations'
import { IntegrationStore } from '../../src/main/integrations/store'
import { settingsPath } from '../../src/main/projects/settings'
import { killRunningHarnessScripts } from '../../src/main/workflow/profile'
import { CLAUDE_AI_ONLY } from '../../src/shared/integrations/catalogue'
import { defaultProjectSettings } from '../../src/shared/projects/action-templates'
import type { VendorAccount } from '../../src/shared/vendors/account'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

// The module's default export subscribes to the app's quit: Electron's app, which a test has not.
vi.mock('electron', () => ({ app: { on: () => undefined } }))

const STUB = join(import.meta.dirname, '..', 'fixtures', 'integrations', 'claude-mcp-web-stub.mjs')
const WORK = 'work-0001'
const REFUSAL = "--web isn't available yet. To add the server to your local config, remove --web and use --transport http for an https address."
const SLACK_URL = 'https://mcp.slack.com/mcp'
const INSTALL_LINK = `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Slack&connectorUrl=${encodeURIComponent(SLACK_URL)}`

let root: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-claude-ai-')))
})

afterEach(() => {
  removeTestTree(root)
})

interface Bench {
  call: (channel: string, input: unknown) => Promise<unknown>
  opened: string[]
  /** What the stand-in was started with, one entry per start. */
  runs: () => { args: string[]; configDir: string | null }[]
  workFolder: string
}

/**
 * Three Projects: `work` on the Claude account Work (a folder of its own), `first` on the first Claude account (no
 * folder, no variable), `codex` with Codex as its Vendor. `binary` — the Claude Code to run; `mode` — the stand-in's answer.
 */
function bench(options: { binary?: string | undefined; mode?: 'refuse' | 'web' | 'quiet' | 'wait' | 'hang'; timeoutMs?: number; killAfterMs?: number } = {}): Bench {
  const data = join(root, 'worfy-data')
  const log = join(root, 'claude-runs.jsonl')
  const workFolder = join(root, '.claude-work')
  const store = new IntegrationStore(join(data, 'integrations'))
  const projects = [
    { id: 'work', name: 'Work project' },
    { id: 'first', name: 'First project' },
    { id: 'codex', name: 'Codex project' },
    { id: 'gone', name: 'Gone project' },
  ]
  const dataDir = (id: string): string => join(data, 'projects', id)
  // `gone` names a Claude account the Machine no longer has.
  const settings = { work: { vendorAccounts: { claude: WORK } }, first: {}, codex: { defaultVendor: 'codex' }, gone: { vendorAccounts: { claude: 'gone-0001' } } }
  for (const [id, extra] of Object.entries(settings)) {
    mkdirSync(dataDir(id), { recursive: true })
    writeFileSync(settingsPath(dataDir(id)), `${JSON.stringify({ ...defaultProjectSettings('plugin'), ...extra })}\n`)
  }
  const accounts: VendorAccount[] = [
    { id: 'claude-first', vendor: 'claude', label: 'Personal', folder: null, signIn: { email: 'me@example.com', organization: null }, addedAt: null },
    { id: WORK, vendor: 'claude', label: 'Work', folder: workFolder, signIn: { email: 'dev@example.com', organization: 'Example Org' }, addedAt: '2026-12-08T10:00:00.000Z' },
    { id: 'codex-first', vendor: 'codex', label: null, folder: null, signIn: null, addedAt: null },
  ]
  const opened: string[] = []
  const module = integrationsHandlers({
    store: () => store,
    projects: { list: () => projects, dataDir },
    accounts: () => accounts,
    claudeAi: {
      binary: () => ('binary' in options ? options.binary : STUB),
      // The test's environment as the agent's — Windows needs its system variables to start a program — without a
      // CLAUDE_CONFIG_DIR of its own, so the stand-in sees only the one main adds.
      env: () =>
        Promise.resolve({
          ...Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'CLAUDE_CONFIG_DIR')),
          WORFY_CLAUDE_STUB_LOG: log,
          WORFY_CLAUDE_STUB_MODE: options.mode ?? 'refuse',
          WORFY_CLAUDE_STUB_PID: join(root, 'claude-stub.pid'),
        }),
      open: (url) => {
        opened.push(url)
        return Promise.resolve()
      },
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
      ...(options.killAfterMs === undefined ? {} : { killAfterMs: options.killAfterMs }),
    },
  })
  const call = async (channel: string, input: unknown): Promise<unknown> => {
    const handler = module.find((entry) => entry.channel.name === channel)
    if (handler === undefined) throw new Error(`no handler for ${channel}`)
    return handler.handle(handler.channel.input.parse(input), { event: {} as never })
  }
  const runs = (): { args: string[]; configDir: string | null }[] =>
    existsSync(log)
      ? readFileSync(log, 'utf8')
          .split('\n')
          .filter((line) => line !== '')
          .map((line) => JSON.parse(line) as { args: string[]; configDir: string | null })
      : []
  return { call, opened, runs, workFolder }
}

describe('the rows «claude.ai only»', () => {
  it('start with Slack, on its own server, and are not rows of the catalogue an Integration is added from', () => {
    expect(CLAUDE_AI_ONLY[0]).toMatchObject({ key: 'slack', name: 'Slack', url: SLACK_URL })
  })
})

describe('«Add to claude.ai»', () => {
  it('runs `claude mcp add --web` with the folder of the Project`s account, and opens the install link when Claude Code refuses', async () => {
    const { call, opened, runs, workFolder } = bench({ mode: 'refuse' })
    const answer = await call('integrations.addToClaudeAi', { projectId: 'work', service: 'slack' })
    expect(runs()).toEqual([{ args: ['mcp', 'add', '--web', 'Slack', SLACK_URL], configDir: workFolder }])
    expect(opened).toEqual([INSTALL_LINK])
    expect(answer).toEqual({
      way: 'link',
      url: INSTALL_LINK,
      refusal: `Claude Code exited with 1: ${REFUSAL}`,
      account: { label: 'Work', email: 'dev@example.com', organization: 'Example Org' },
    })
  })

  it('opens the claude.ai page Claude Code names when `--web` takes the server', async () => {
    const { call, opened, runs, workFolder } = bench({ mode: 'web' })
    const answer = await call('integrations.addToClaudeAi', { projectId: 'work', service: 'slack' })
    expect(runs()).toEqual([{ args: ['mcp', 'add', '--web', 'Slack', SLACK_URL], configDir: workFolder }])
    expect(opened).toEqual(['https://claude.ai/customize/connectors/example-0001'])
    expect(answer).toMatchObject({ way: 'web', url: 'https://claude.ai/customize/connectors/example-0001', refusal: null })
  })

  it('opens the connectors page of claude.ai when `--web` takes the server and names no page', async () => {
    const { call, opened } = bench({ mode: 'quiet' })
    const answer = await call('integrations.addToClaudeAi', { projectId: 'work', service: 'slack' })
    expect(opened).toEqual(['https://claude.ai/customize/connectors'])
    expect(answer).toMatchObject({ way: 'web', refusal: null })
  })

  it('runs the first account with no CLAUDE_CONFIG_DIR: the folder Claude Code uses now', async () => {
    const { call, runs } = bench({ mode: 'web' })
    const answer = await call('integrations.addToClaudeAi', { projectId: 'first', service: 'slack' })
    expect(runs()).toEqual([{ args: ['mcp', 'add', '--web', 'Slack', SLACK_URL], configDir: null }])
    expect(answer).toMatchObject({ account: { label: 'Personal', email: 'me@example.com', organization: null } })
  })

  it('opens the install link when the build has no Claude Code binary, and says so', async () => {
    const { call, opened, runs } = bench({ binary: undefined })
    const answer = await call('integrations.addToClaudeAi', { projectId: 'work', service: 'slack' })
    expect(runs()).toEqual([])
    expect(opened).toEqual([INSTALL_LINK])
    expect(answer).toMatchObject({ way: 'link', refusal: 'no Claude Code binary in this build' })
  })

  it('refuses a Project on Codex: nothing runs and nothing opens', async () => {
    const { call, opened, runs } = bench({ mode: 'web' })
    await expect(call('integrations.addToClaudeAi', { projectId: 'codex', service: 'slack' })).rejects.toThrow(/Codex/u)
    expect(runs()).toEqual([])
    expect(opened).toEqual([])
  })

  // The product's limit is 2 minutes; the tests pass short ones through the deps. `killAfterMs` of the first is far over
  // the bound, so only SIGTERM can end its run in time; the second's stand-in ignores SIGTERM, so only SIGKILL can.
  it.each([
    { mode: 'wait' as const, killAfterMs: 60_000, stops: 'SIGTERM' },
    { mode: 'hang' as const, killAfterMs: 300, stops: 'SIGKILL when SIGTERM is ignored' },
  ])('stops a Claude Code that does not answer within the limit ($stops) and opens the install link', async ({ mode, killAfterMs }) => {
    const { call, opened } = bench({ mode, timeoutMs: ms(1_000), killAfterMs })
    const pidFile = join(root, 'claude-stub.pid')
    const alive = (pid: number): boolean => {
      try {
        process.kill(pid, 0)
        return true
      } catch {
        return false
      }
    }
    try {
      // Bounded here, so a run that is never stopped fails as an answer, not as the test's own timeout.
      const answer = await Promise.race([
        call('integrations.addToClaudeAi', { projectId: 'work', service: 'slack' }),
        new Promise((resolve) => setTimeout(() => resolve('no answer'), ms(5_000))),
      ])
      expect(answer).toMatchObject({ way: 'link', url: INSTALL_LINK, refusal: expect.stringMatching(/^Claude Code did not answer in [\d.]+ s$/u) as unknown })
      expect(opened).toEqual([INSTALL_LINK])
      expect(alive(Number(readFileSync(pidFile, 'utf8')))).toBe(false)
    } finally {
      // Nothing is left behind, even when the run was not stopped.
      if (existsSync(pidFile)) {
        const pid = Number(readFileSync(pidFile, 'utf8'))
        if (alive(pid)) process.kill(pid, 'SIGKILL')
      }
    }
  })

  it('a Claude Code that does not answer ends with worfy (worfy-polish ticket 575)', { timeout: ms(30_000) }, async () => {
    const { call } = bench({ mode: 'wait', timeoutMs: ms(60_000), killAfterMs: ms(60_000) })
    const pidFile = join(root, 'claude-stub.pid')
    const run = call('integrations.addToClaudeAi', { projectId: 'work', service: 'slack' })
    try {
      await vi.waitFor(() => expect(existsSync(pidFile) && readFileSync(pidFile, 'utf8')).toMatch(/^\d+$/u), { timeout: ms(10_000) })
      // What the exit of worfy does (endOnExit); the run ends far before its limits.
      killRunningHarnessScripts()
      expect(await run).toMatchObject({ way: 'link' })
      expect(() => process.kill(Number(readFileSync(pidFile, 'utf8')), 0)).toThrow()
    } finally {
      if (existsSync(pidFile)) {
        try {
          process.kill(Number(readFileSync(pidFile, 'utf8')), 'SIGKILL')
        } catch {
          // Gone already.
        }
      }
    }
  })

  it('refuses a Project whose Claude account the Machine no longer has: the connector goes to no other account', async () => {
    const { call, opened, runs } = bench({ mode: 'web' })
    await expect(call('integrations.addToClaudeAi', { projectId: 'gone', service: 'slack' })).rejects.toThrow(/not on this Machine/u)
    await expect(call('integrations.claudeAi', { projectId: 'gone' })).rejects.toThrow(/not on this Machine/u)
    expect(runs()).toEqual([])
    expect(opened).toEqual([])
  })

  it('refuses a service that is not a row «claude.ai only»', async () => {
    const { call, opened, runs } = bench({ mode: 'web' })
    await expect(call('integrations.addToClaudeAi', { projectId: 'work', service: 'linear' })).rejects.toThrow(/claude\.ai only/u)
    expect(runs()).toEqual([])
    expect(opened).toEqual([])
  })
})

describe('the hint of «Add to claude.ai»', () => {
  it('names the account of the Project: its label, e-mail and organisation; a Project on Codex is not offered the button', async () => {
    const { call, runs } = bench()
    expect(await call('integrations.claudeAi', { projectId: 'work' })).toEqual({ offered: true, account: { label: 'Work', email: 'dev@example.com', organization: 'Example Org' } })
    expect(await call('integrations.claudeAi', { projectId: 'codex' })).toMatchObject({ offered: false })
    // Asking runs nothing.
    expect(runs()).toEqual([])
  })
})
