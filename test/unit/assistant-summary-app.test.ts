// The text of Summary in the running app (worfy-polish ticket 370; src/main/assistant/summary/app.ts): what the app gives
// its writer — whether the Assistant runs, what the Limits and the daily limit say to worfy and to the person's button — and
// that the words of the Summary reach the Agent SDK. The writer, the SDK and the Limits are stand-ins; the usage ledger is a
// real one, anew for each test, and the settings are the app's own, in a temporary data folder.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LimitsState } from '../../src/shared/agent/limits'
import type { SummarySources } from '../../src/main/assistant/summary/install'

const app = vi.hoisted(() => ({ assistant: null as object | null, limits: { windows: {} } as LimitsState, sources: null as unknown, ledger: null as unknown, stopped: 0, queries: [] as unknown[], reads: [] as unknown[] }))

const temp = mkdtempSync(join(tmpdir(), 'worfy-summary-app-'))
vi.stubEnv('WORFY_DATA_DIR', temp)

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', getPreferredSystemLanguages: () => ['en'], on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  Notification: class {},
  dialog: {},
  shell: {},
}))
vi.mock('../../src/main/assistant/session/app', () => ({ appAssistant: () => app.assistant, onAssistantRun: () => () => undefined }))
vi.mock('../../src/main/agent/limits', async (original) => ({ ...(await original<typeof import('../../src/main/agent/limits')>()), appLimits: () => ({ snapshot: () => app.limits }) }))
vi.mock('../../src/main/assistant/budget/ledger', async (original) => ({ ...(await original<typeof import('../../src/main/assistant/budget/ledger')>()), appAssistantUsage: () => app.ledger }))
vi.mock('../../src/main/assistant/summary/install', () => ({
  installSummary: (sources: unknown) => {
    app.sources = sources
    return { teller: {}, stop: () => void (app.stopped += 1) }
  },
}))
vi.mock('../../src/main/workflow/folder', async (original) => ({ ...(await original<typeof import('../../src/main/workflow/folder')>()), projectLayouts: () => ({ get: (root: string) => Promise.resolve({ root }) }) }))
vi.mock('../../src/main/ipc/tickets', async (original) => ({
  ...(await original<typeof import('../../src/main/ipc/tickets')>()),
  readTicketFile: (...asked: unknown[]) => {
    app.reads.push(asked)
    return Promise.resolve({ path: '', relative: null, text: 'the file' })
  },
}))
vi.mock('../../src/main/agent/env', async (original) => ({ ...(await original<typeof import('../../src/main/agent/env')>()), agentEnv: () => Promise.resolve({ env: {} }) }))
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: (request: unknown) => {
    app.queries.push(request)
    throw new Error('no request goes out of a test')
  },
}))

const { appAssistantSummary, startAssistantSummary } = await import('../../src/main/assistant/summary/app')
const { AssistantUsageLedger } = await import('../../src/main/assistant/budget/ledger')
const { claudeHaikuQuery } = await import('../../src/main/vendors/claude/narrator')
const { removeTestTree } = await import('../remove')

const changed = new Set<() => void>()
const reloads = new Set<() => void>()
const window = { onReload: (listener: () => void) => (reloads.add(listener), () => void reloads.delete(listener)), openItems: () => [], subscribe: (listener: () => void) => (changed.add(listener), () => void changed.delete(listener)), keptSummary: () => undefined, keepSummary: () => undefined, changed: () => undefined }
let sources: SummarySources
let ledger: InstanceType<typeof AssistantUsageLedger>
let stop: () => void
beforeEach(() => {
  ledger = new AssistantUsageLedger({ dataDir: mkdtempSync(join(temp, 'ledger-')), now: () => Date.now() })
  Object.assign(app, { assistant: null, limits: { windows: {} }, ledger, stopped: 0, queries: [], reads: [] })
  stop = startAssistantSummary(window as never)
  sources = app.sources as SummarySources
})
afterEach(() => stop())
afterAll(() => {
  vi.unstubAllEnvs()
  removeTestTree(temp)
})

describe('what the app gives the writer', () => {
  it('whether the Assistant runs, now; and only a switch of it is news', () => {
    expect(sources.on()).toBe(false)
    let news = 0
    const stops = sources.changes.map((follow) => follow(() => void (news += 1)))
    for (const listener of changed) listener()
    expect(news).toBe(0)
    app.assistant = {}
    expect(sources.on()).toBe(true)
    for (const listener of changed) listener()
    for (const listener of changed) listener()
    expect(news).toBe(1)
    app.assistant = null
    expect(sources.on()).toBe(false)
    for (const each of stops) each()
  })

  it('the gate: the 80 % of the 5-hour window and the daily limit hold worfy, not the button', () => {
    expect(sources.gate(false)).toEqual({ ok: true })
    const now = Date.now()
    app.limits = { windows: { five_hour: { utilization: 0.9, resetsAt: Math.floor(now / 1000) + 3600, status: null, receivedAt: now, source: 'sdk' } } }
    expect(sources.gate(false)).toMatchObject({ ok: false, reason: 'limits' })
    expect(sources.gate(true)).toEqual({ ok: true })
    app.limits = { windows: {} }
    const call = { kind: 'summary' as const, source: null, wakeId: null, model: 'claude-haiku-5-5', usage: { inputTokens: 1, outputTokens: 1, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 }, costUsd: 0 }
    for (let n = 0; n < 199; n++) ledger.noteCall(call)
    expect(sources.gate(false)).toEqual({ ok: true })
    ledger.noteCall(call)
    expect(sources.gate(false)).toMatchObject({ ok: false, reason: 'daily-limit' })
    expect(sources.gate(true)).toEqual({ ok: true })
  })

  it('the gate: the week of another model, used up, holds nothing, for the text comes from Haiku; the week of Haiku holds the button too (worfy-polish ticket 615)', () => {
    const now = Date.now()
    const refused = { utilization: 1, resetsAt: Math.floor(now / 1000) + 3600, status: 'rejected', receivedAt: now, source: 'sdk' }
    app.limits = { windows: { seven_day_opus: refused, seven_day_sonnet: refused } }
    expect([sources.gate(false), sources.gate(true)]).toEqual([{ ok: true }, { ok: true }])
    app.limits = { windows: { seven_day_haiku: refused } }
    expect([sources.gate(false), sources.gate(true)]).toMatchObject([{ window: 'seven_day_haiku' }, { window: 'seven_day_haiku' }])
  })

  it('the text of a Ticket by the layout of its Project, from the branch its status came from', async () => {
    const ticket = { epic: 'cart', num: 1, slug: 'vat', title: 'VAT', state: 'work', fromBranch: 'cart/01' }
    expect(await sources.ticketText('/work/shop-api', ticket as never)).toBe('the file')
    expect(app.reads).toEqual([[{ root: '/work/shop-api' }, { epic: 'cart', num: 1, slug: 'vat' }, { branch: 'cart/01' }]])
  })

  it('that the file of the section was written over by a move of the Assistant', () => {
    let news = 0
    const stopNews = sources.store.onReload!(() => void (news += 1))
    for (const listener of reloads) listener()
    stopNews()
    for (const listener of reloads) listener()
    expect(news).toBe(1)
  })

  it('stops with the section', () => {
    expect(appAssistantSummary()).not.toBeNull()
    stop()
    expect(app.stopped).toBe(1)
    expect(appAssistantSummary()).toBeNull()
  })
})

it('the instructions and the room for the answer reach the Agent SDK', async () => {
  const request = { prompt: (async function* () {})(), cwd: join(temp, 'narrator'), stderr: () => undefined }
  await expect(claudeHaikuQuery({ systemPrompt: 'Tell what goes on.', maxOutputTokens: 8192 })(request as never)).rejects.toThrow('no request goes out of a test')
  expect(app.queries).toMatchObject([{ options: { systemPrompt: 'Tell what goes on.', tools: [], env: { CLAUDE_CODE_MAX_OUTPUT_TOKENS: '8192' } } }])
})
