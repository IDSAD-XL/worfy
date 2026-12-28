// What the requests worfy makes by itself are told of the Limits reaches the app's Limits (worfy-polish tickets 519, 566): a wake they
// refused is known as refused, so the next one waits for the reset instead of asking in vain. The wiring, the decision to
// wake, the Limits and the usage ledger are the app's own over a temporary data folder; the Agent SDK is a stand-in, and so
// are the attention core and the closed list. No Claude Code starts.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, expect, it, vi } from 'vitest'
import type { AttentionItem } from '../../src/shared/assistant/attention'

const app = vi.hoisted(() => ({ prompts: [] as unknown[], items: [] as unknown[], listeners: new Set<() => void>(), window: 'five_hour', resetsAt: 0 }))
const temp = mkdtempSync(join(tmpdir(), 'worfy-assistant-refusal-'))
vi.stubEnv('WORFY_DATA_DIR', temp)
vi.stubEnv('WORFY_AGENT', 'real')

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', getPreferredSystemLanguages: () => ['en'], on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  Notification: class {},
  dialog: {},
  shell: {},
}))
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: ({ prompt }: { prompt: unknown }) => {
    app.prompts.push(prompt)
    return {
      close: () => undefined,
      async *[Symbol.asyncIterator]() {
        await Promise.resolve()
        yield { type: 'system', subtype: 'init', model: 'claude-opus-5-6' }
        yield { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: app.window, resetsAt: app.resetsAt }, uuid: 'u', session_id: 's' }
        yield { type: 'result', subtype: 'success', is_error: true, result: "You've hit your session limit", total_cost_usd: 0, usage: {} }
      },
    }
  },
}))
vi.mock('../../src/main/agent/env', async (original) => ({ ...(await original<object>()), agentEnv: () => Promise.resolve({ env: { PATH: '/usr/bin' }, from: 'login-shell', error: null }) }))
vi.mock('../../src/main/mcp/app-server', async (original) => ({ ...(await original<object>()), worfyAppForSession: () => Promise.resolve({ server: { type: 'sdk', name: 'worfy-app', instance: {} }, instructions: '' }) }))
vi.mock('../../src/main/harness/locate', async (original) => ({ ...(await original<object>()), currentHarness: () => ({ kind: 'none' }) }))
vi.mock('../../src/main/assistant/core/app', async (original) => ({
  ...(await original<object>()),
  appAttentionCore: () => ({ items: (scope: string | null) => (scope === null ? app.items : []), mark: () => undefined, subscribe: (listener: () => void) => (app.listeners.add(listener), () => app.listeners.delete(listener)) }),
}))
vi.mock('../../src/main/assistant/actions/app', () => ({ startClosedList: () => () => undefined }))

const { appLimits } = await import('../../src/main/agent/limits')
const { appAssistantUsage } = await import('../../src/main/assistant/budget/ledger')
const { onAssistantRun, startAssistant } = await import('../../src/main/assistant/session/app')
const { claudeAssistantQuery } = await import('../../src/main/vendors/claude/assistant-session')
const { claudeConnectorQuery } = await import('../../src/main/vendors/claude/connector-check')
const { claudeHaikuQuery } = await import('../../src/main/vendors/claude/narrator')
const { claudeOneShot } = await import('../../src/main/vendors/claude/one-shot')
const { removeTestTree } = await import('../remove')

// The app's parts live as long as the file: each pass begins with no item, no wake and no refusal of the one before it.
beforeEach(() => {
  app.items.length = 0
  app.prompts.length = 0
  removeTestTree(join(temp, 'assistant', 'wake.json'))
  app.resetsAt = Math.round(Date.now() / 1000) + 3 * 3600
})
afterAll(() => {
  appLimits().stop()
  vi.unstubAllEnvs()
  removeTestTree(temp)
})

const CONNECTOR = { connector: { name: 'claude.ai Slack', url: 'https://mcp.slack.com/mcp', tools: [{ name: 'slack_read_channel', readOnly: true }] }, others: [], readTools: ['slack_read_channel'], outputSchema: {} }

it.each([
  ['the Session of a wake and of the Chat', 'window_of_the_session', () => claudeAssistantQuery({ sessionId: 's-1', wakeId: 'w-1' }, 'the prompt')],
  ['the check of a source', 'window_of_the_check', () => claudeConnectorQuery(CONNECTOR as never, {} as never)],
  ['the text of Summary', 'window_of_the_summary', () => claudeHaikuQuery()({ prompt: 'the digest', cwd: join(temp, 'narrator'), stderr: () => undefined } as never)],
] as const)('%s: a refusal is known to the app', async (_what, window, start) => {
  app.window = window
  const seen: unknown[] = []
  for await (const message of (await start()) as AsyncIterable<unknown>) seen.push(message)
  expect(seen).toHaveLength(3)
  expect(appLimits().snapshot().windows[window]).toMatchObject({ status: 'rejected', resetsAt: app.resetsAt })
  appLimits().recordSdkMessage({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: window, resetsAt: app.resetsAt } })
})

it('a single request (a draft, a Code story, a decision about Jira): a refusal is known to the app, and the request says it has no answer', async () => {
  app.window = 'window_of_the_one_shot'
  await expect(claudeOneShot('the prompt', { cwd: temp, outputSchema: { type: 'object' } })).rejects.toThrow(/gave no answer/u)
  expect(appLimits().snapshot().windows[app.window]).toMatchObject({ status: 'rejected', resetsAt: app.resetsAt })
  appLimits().recordSdkMessage({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: app.window, resetsAt: app.resetsAt } })
})

it('after a wake the Limits refused, the next urgent one waits for their reset: no request goes out, and the day counts one wake', async () => {
  app.window = 'five_hour'
  const before = appAssistantUsage().automaticWakesToday()
  const stopped = (n: number): void => {
    const at = Date.now()
    const item: AttentionItem = { id: `machine|run|run-${n}|run-stopped|${at}`, source: 'autopilot', projectId: null, subject: { kind: 'run', id: `run-${n}`, label: 'r' }, kind: 'run-stopped', text: 't', startedAt: at, updatedAt: at, revision: 'r', state: 'new', duty: null, events: 1 }
    app.items.push(item)
    for (const listener of app.listeners) listener()
  }
  const ran = vi.fn()
  const unfollow = onAssistantRun(ran)
  const stop = startAssistant({ on: () => undefined } as never)!
  try {
    stopped(1)
    await vi.waitFor(() => expect(ran).toHaveBeenCalledTimes(1))
    for (const n of [2, 3]) {
      stopped(n)
      // The look of the change, and what it might have started.
      await new Promise((done) => setTimeout(done, 50))
    }
    expect({ asked: app.prompts.length, wakes: appAssistantUsage().automaticWakesToday() - before }).toEqual({ asked: 1, wakes: 1 })
    // The Limits allow work again before the reset: all three go with one wake.
    appLimits().recordSdkMessage({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', resetsAt: app.resetsAt } })
    await vi.waitFor(() => expect(app.prompts).toHaveLength(2))
    for (const n of [1, 2, 3]) expect(app.prompts[1]).toContain(`run-${n}`)
    // Refused again, and allowed for the next pass once the app knows of it.
    await vi.waitFor(() => expect(ran).toHaveBeenCalledTimes(2))
  } finally {
    unfollow()
    stop()
    appLimits().recordSdkMessage({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', resetsAt: app.resetsAt } })
  }
})
