// The Chat with the Assistant in the running app (src/main/assistant/session/app.ts; worfy-polish ticket 371): where its
// state lies, that the Limits and the daily limit of the settings hold its compaction, and that its start and end reach
// who shows them; and that the first message of an automatic wake names no item the user put out of sight (worfy-polish 446). The decision to wake, the closed list, the Limits and Claude Code are stand-ins; the settings and the
// usage ledger are the app's own, in a temporary data folder.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LimitsState } from '../../src/shared/agent/limits'
import type { AttentionItem } from '../../src/shared/assistant/attention'
import type { AssistantSessionSpec } from '../../src/main/vendors/claude/assistant-session'
import type { WakeLoopOptions } from '../../src/main/assistant/wake/loop'
import type { AssistantWake } from '../../src/main/assistant/wake/planner'

const app = vi.hoisted(() => ({ limits: { windows: {} } as LimitsState, started: [] as { spec: AssistantSessionSpec; prompt: string }[], refused: false, items: [] as AttentionItem[], during: null as (() => Promise<void>) | null, onWake: null as WakeLoopOptions['onWake'] | null }))

const temp = mkdtempSync(join(tmpdir(), 'worfy-assistant-chat-app-'))
vi.stubEnv('WORFY_DATA_DIR', temp)

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', getPreferredSystemLanguages: () => ['en'], on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  Notification: class {},
  dialog: {},
  shell: {},
}))
vi.mock('../../src/main/agent/limits', async (original) => ({ ...(await original<typeof import('../../src/main/agent/limits')>()), appLimits: () => ({ snapshot: () => app.limits }) }))
vi.mock('../../src/main/assistant/core/app', async (original) => ({ ...(await original<object>()), appAttentionCore: () => ({ items: (scope: string | null) => (scope === null ? app.items : []) }) }))
// What it reads of the Projects starts the login shell and scripts: test/contract/assistant-chat-facts.test.ts has it.
vi.mock('../../src/main/assistant/session/facts-app', () => ({ gatherChatFacts: (language: string) => Promise.resolve({ timeZone: 'Europe/Lisbon', language, skills: '/home/someone/.claude/skills', projects: [] }) }))
vi.mock('../../src/main/assistant/actions/app', () => ({ startClosedList: () => () => undefined }))
vi.mock('../../src/main/assistant/wake/app', () => ({
  startAssistantWake: (onWake: WakeLoopOptions['onWake']) => (app.onWake = onWake, {
    escalate: () => null,
    userMessage: () => {
      const wake: AssistantWake = { type: 'wake', id: 'user-1', reason: 'user', at: Date.now(), items: [] }
      onWake(wake, () => undefined)
      return wake
    },
    stop: () => undefined,
  }),
}))
vi.mock('../../src/main/vendors/claude/assistant-session', async (original) => ({
  ...(await original<typeof import('../../src/main/vendors/claude/assistant-session')>()),
  claudeAssistantQuery: (spec: AssistantSessionSpec, prompt: string) => {
    app.started.push({ spec, prompt })
    return Promise.resolve({
      close: () => undefined,
      async *[Symbol.asyncIterator]() {
        await Promise.resolve()
        yield { type: 'system', subtype: 'init', session_id: spec.sessionId, model: 'claude-opus-5-6' }
        await app.during?.()
        if (app.refused) return void (yield { type: 'result', subtype: 'success', is_error: true, result: 'You’ve hit your limit', total_cost_usd: 0, usage: {}, modelUsage: {} })
        if (prompt.startsWith('/compact')) yield { type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'manual', pre_tokens: 90_000, post_tokens: 3_000 } }
        else for (const tokens of [25_000, 90_000]) yield { type: 'assistant', parent_tool_use_id: null, message: { usage: { input_tokens: tokens, output_tokens: 1 } } }
        yield { type: 'result', subtype: 'success', is_error: false, result: 'Yes.', total_cost_usd: 1, usage: {}, modelUsage: { opus: { inputTokens: 1, outputTokens: 1, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } } }
      },
    })
  },
}))

const { appChangeCards } = await import('../../src/main/assistant/calls/app')
const { appAssistant, onChatCompacting, startAssistant } = await import('../../src/main/assistant/session/app')
const { appChatQuestions } = await import('../../src/main/assistant/session/question')
const { appJiraSites } = await import('../../src/main/assistant/sources/jira-sites-app')
const { appDuties } = await import('../../src/main/assistant/duties/app')
const { appAssistantUsage } = await import('../../src/main/assistant/budget/ledger')
const { CHAT_CACHE_MS, CHAT_COMPACT_AFTER_MS } = await import('../../src/main/assistant/session/chat')
const { CHAT_SILENCE_MS } = await import('../../src/main/assistant/session/runner')
const { projectStore } = await import('../../src/main/projects/store')
const { appSettingsStore } = await import('../../src/main/settings/store')
const { removeTestTree } = await import('../remove')

const DAY = 24 * 60 * 60_000
let day = 0
let stop: (() => void) | null
beforeEach(() => {
  // A day of its own for each test: the ledger is the app's one, and counts the wakes of the day.
  vi.useFakeTimers({ now: new Date(2026, 11, 1, 10).getTime() + ++day * DAY })
  Object.assign(app, { limits: { windows: {} }, started: [], refused: false, items: [], during: null })
  vi.stubEnv('WORFY_AGENT', 'real')
  stop = startAssistant({ on: () => undefined } as never)
})
afterEach(() => {
  stop?.()
  vi.useRealTimers()
})
afterAll(() => {
  vi.unstubAllEnvs()
  removeTestTree(temp)
})

const compactions = (): number => app.started.filter((each) => each.prompt.startsWith('/compact')).length
const say = async (text: string) => {
  const run = appAssistant()!.userMessage(text)
  await vi.advanceTimersByTimeAsync(0)
  return run
}

describe('the Chat of the running app', () => {
  it("keeps its Session in assistant/chat.json of worfy's data folder, and compacts it once in its pause as one automatic wake", async () => {
    const seen: boolean[] = []
    const unfollow = onChatCompacting(() => void seen.push(appAssistant()!.compacting()))
    const run = await say('Hi')
    expect(run).toMatchObject({ outcome: 'answered' })
    const file = join(temp, 'assistant', 'chat.json')
    expect(existsSync(file)).toBe(true)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ conversation: { sessionId: run!.sessionId, lastMessageAt: Date.now() } })
    const before = appAssistantUsage().automaticWakesToday()
    await vi.advanceTimersByTimeAsync(CHAT_COMPACT_AFTER_MS)
    expect(compactions()).toBe(1)
    expect(seen).toEqual([true, false])
    expect(appAssistantUsage().automaticWakesToday()).toBe(before + 1)
    unfollow()
  })

  it('the Limits hold the compaction from the share at which they hold an automatic wake, and never the message', async () => {
    app.limits = { windows: { five_hour: { utilization: 0.81, resetsAt: Date.now() / 1000 + 3 * 3600, status: 'allowed', receivedAt: Date.now(), source: 'sdk' } } } as LimitsState
    expect(await say('Hi')).toMatchObject({ outcome: 'answered' })
    await vi.advanceTimersByTimeAsync(2 * CHAT_CACHE_MS)
    expect(compactions()).toBe(0)
  })

  it('the week of another model, used up, holds no compaction (worfy-polish ticket 610)', async () => {
    app.limits = { windows: { seven_day_sonnet: { utilization: 1, resetsAt: Date.now() / 1000 + 72 * 3600, status: 'rejected', receivedAt: Date.now(), source: 'sdk' } } } as LimitsState
    expect(await say('Hi')).toMatchObject({ outcome: 'answered' })
    await vi.advanceTimersByTimeAsync(CHAT_COMPACT_AFTER_MS)
    expect(compactions()).toBe(1)
  })

  it('a message the Limits refuse tells when they reset, by what the app knows of them', async () => {
    const resetsAt = Date.now() / 1000 + 3 * 3600
    app.limits = { windows: { five_hour: { utilization: 1, resetsAt, status: 'rejected', receivedAt: Date.now(), source: 'sdk' } } } as LimitsState
    app.refused = true
    expect(await say('Hi')).toMatchObject({ outcome: 'no-answer', trouble: { kind: 'limits', until: resetsAt * 1000 } })
  })

  // worfy-polish ticket 564.
  it('its Claude Code is started with the refusal of a Jira site that is off', async () => {
    appJiraSites().found('claude.ai Atlassian', [{ id: 'cloud-a', url: 'https://acme.atlassian.net' }, { id: 'cloud-b', url: 'https://birch.atlassian.net' }])
    appJiraSites().setOn('cloud-b', false)
    await say('Hi')
    const { refuse } = app.started[0]!.spec.freedom!
    expect(refuse!('mcp__claude_ai_Atlassian__getJiraIssue', { cloudId: 'cloud-b', issueIdOrKey: 'ST-1' })).toContain('birch.atlassian.net off')
    expect(refuse!('mcp__claude_ai_Atlassian__getJiraIssue', { cloudId: 'cloud-a', issueIdOrKey: 'ST-1' })).toBeNull()
  })

  // worfy-polish ticket 558.
  it('an open question of Claude Code turns the limit of silence off; a card of the same turn that waits for Accept does not', async () => {
    const reading = { title: 'Rename', about: null, rows: [], list: [], note: null, link: null, schedule: null }
    const change = { id: 'c-1', channel: 'projects.rename', machine: null, reading, state: 'waiting', error: null, undo: null, undone: false }
    mkdirSync(join(temp, 'assistant'), { recursive: true })
    writeFileSync(join(temp, 'assistant', 'change-cards.json'), JSON.stringify({ cards: [{ id: 'card-1', at: Date.now(), turn: 'user-1', request: 'Hi', state: 'waiting', notice: null, changes: [change] }], untold: [] }))
    expect(appChangeCards().view()).toMatchObject([{ id: 'card-1', state: 'waiting' }])
    app.during = () => new Promise(() => undefined)
    let run: { outcome: string } | undefined
    void appAssistant()!.userMessage('Hi')!.then((ended) => (run = ended))
    await vi.advanceTimersByTimeAsync(0)
    const asked = appChatQuestions().asker.ask({ toolName: 'Bash', subject: 'Bash', title: null, description: null, blockedPath: null, suggestions: [], toolUseId: 'toolu_1', input: { command: 'rm -rf ./x' }, remember: null, signal: new AbortController().signal, options: [{ id: 'allow', kind: 'allow', label: 'Allow' }, { id: 'deny', kind: 'deny', label: 'Deny' }] } as never)
    await vi.advanceTimersByTimeAsync(2 * CHAT_SILENCE_MS)
    expect(run).toBeUndefined()
    appChatQuestions().answer(appChatQuestions().open()[0]!.requestId, 'allow')
    expect(await asked).toBe('allow')
    await vi.advanceTimersByTimeAsync(CHAT_SILENCE_MS - 1)
    expect(run).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(run).toMatchObject({ outcome: 'timed-out' })
    expect(appChangeCards().view()).toMatchObject([{ state: 'waiting' }])
  })

  it('the first message of an automatic wake lists the open items worfy cannot check again, without those the user put out of sight', async () => {
    const at = Date.now()
    const item = (source: 'slack' | 'jira'): AttentionItem => ({ id: `${source}-item`, source, projectId: null, subject: { kind: 'message', id: `${source}-1`, label: `${source} label` }, kind: 'message', text: `text of ${source}`, startedAt: at, updatedAt: at, revision: 'r1', state: 'new', duty: `source:${source}`, events: 1 })
    app.items = [item('slack'), item('jira')]
    appDuties().configure('source:slack', { enabled: false })
    app.onWake!({ type: 'wake', id: 'batch-1', reason: 'batch', at, items: [] }, () => undefined)
    await vi.advanceTimersByTimeAsync(0)
    expect(app.started).toHaveLength(1)
    expect(app.started[0]?.prompt).toContain('Open items worfy cannot re-check (1)')
    expect(app.started[0]?.prompt).toContain('text of jira')
    expect(app.started[0]?.prompt).not.toContain('text of slack')
    appDuties().configure('source:slack', { enabled: true })
  })

  it('the daily limit of the settings holds it, and never the message', async () => {
    appSettingsStore().set({ assistant: { dailyWakeLimit: 1 } })
    appAssistantUsage().noteWake('wake-1', false)
    expect(await say('Hi')).toMatchObject({ outcome: 'answered' })
    await vi.advanceTimersByTimeAsync(2 * CHAT_CACHE_MS)
    expect(compactions()).toBe(0)
  })
})

describe('what the Chat of the running app may do (worfy-polish ticket 556)', () => {
  const question = { toolName: 'Bash', toolUseId: 'toolu_1', input: {}, remember: null, signal: new AbortController().signal, options: [{ id: 'allow', kind: 'allow', label: 'Allow' }, { id: 'deny', kind: 'deny', label: 'Deny' }] } as never

  it("everything until the person chooses: the folders of the Projects that are there, the facts, and worfy's question to the person", async () => {
    const projects = vi.spyOn(projectStore(), 'list').mockReturnValue([{ id: 'shop', name: 'shop', path: temp }, { id: 'gone', name: 'gone', path: join(temp, 'gone') }] as never)
    let asked: Promise<unknown> | undefined
    app.during = async () => {
      asked = app.started[0]!.spec.freedom!.asker.ask(question)
      await Promise.resolve()
      expect(appChatQuestions().open()).toHaveLength(1)
    }
    // The tests before it left a conversation that knows the facts.
    appAssistant()!.newChat()
    try {
      expect(await say('Hi')).toMatchObject({ outcome: 'answered' })
    } finally {
      projects.mockRestore()
    }
    const { spec, prompt } = app.started[0]!
    expect(spec.freedom!.directories).toEqual([temp])
    expect(prompt).toContain('Europe/Lisbon')
    // Its Claude Code is gone, and nobody said yes.
    expect(await asked).toBeNull()
    expect(appChatQuestions().open()).toEqual([])
  })

  it('only the data of worfy once the person chose it, from the next message on; a wake never more', async () => {
    const before = appSettingsStore().get().assistant
    await say('Hi')
    appSettingsStore().set({ assistant: { chat: 'own-data' } })
    try {
      await say('And now?')
      app.onWake!({ type: 'wake', id: 'batch-1', reason: 'batch', at: Date.now(), items: [] }, () => undefined)
      await vi.advanceTimersByTimeAsync(0)
    } finally {
      appSettingsStore().set({ assistant: { chat: 'everything' } })
    }
    // Not chosen yet; a repeated run finds the choice it put back.
    expect(before?.chat ?? 'everything').toBe('everything')
    expect(app.started.map(({ spec }) => 'freedom' in spec)).toEqual([true, false, false])
  })
})
