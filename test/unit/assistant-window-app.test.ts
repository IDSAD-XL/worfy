// The Assistant's section in the running app (src/main/assistant/window/app.ts; worfy-assistant ticket 14, item 5): a message
// the user writes in the section goes to the Assistant's own Session (ticket 10: appAssistant, composeAssistant), and it
// is refused while the Assistant is off. The Assistant of ticket 10 is real here (composeAssistant); its decision to wake
// and its Sessions are stand-ins, so no Claude Code starts. worfy's data folder is a temporary one.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Assistant, AssistantRun } from '../../src/main/assistant/session/runner'
import type { WakeLoopOptions } from '../../src/main/assistant/wake/loop'
import type { AssistantWake } from '../../src/main/assistant/wake/planner'
import type { LimitsState } from '../../src/shared/agent/limits'

const app = vi.hoisted(() => ({ assistant: null as Assistant | null, runs: new Set<(run: AssistantRun) => void>(), compacting: new Set<() => void>(), limits: { windows: {} } as LimitsState }))

const temp = mkdtempSync(join(tmpdir(), 'worfy-assistant-window-app-'))
vi.stubEnv('WORFY_DATA_DIR', temp)

vi.mock('../../src/main/assistant/session/app', () => ({
  appAssistant: () => app.assistant,
  onAssistantRun: (listener: (run: AssistantRun) => void) => {
    app.runs.add(listener)
    return () => void app.runs.delete(listener)
  },
  onChatCompacting: (listener: () => void) => {
    app.compacting.add(listener)
    return () => void app.compacting.delete(listener)
  },
}))
// The writer of Summary follows the whole app; it has tests of its own.
vi.mock('../../src/main/assistant/summary/app', () => ({ appAssistantSummary: () => null, startAssistantSummary: () => () => undefined }))

// The Limits the app reads: a stand-in, so no status line file is followed.
vi.mock('../../src/main/agent/limits', async (original) => ({ ...(await original<typeof import('../../src/main/agent/limits')>()), appLimits: () => ({ snapshot: () => app.limits }) }))

const { composeAssistant } = await import('../../src/main/assistant/session/runner')
const { appAssistantWindow, followAssistantRuns, startAssistantWindow } = await import('../../src/main/assistant/window/app')
const { appChatQuestions } = await import('../../src/main/assistant/session/question')
const { ASSISTANT_OFF } = await import('../../src/main/assistant/window/view')
const { removeTree } = await import('../../src/main/storage/remove')

afterAll(() => {
  vi.unstubAllEnvs()
  removeTree(temp)
})

/** Ticket 10's Assistant over stand-ins: each wake answers at once, and `woke` keeps what each Session was given. */
function runningAssistant(): { assistant: Assistant; woke: { reason: string; message: string | undefined }[] } {
  const woke: { reason: string; message: string | undefined }[] = []
  let onWake: WakeLoopOptions['onWake'] = () => undefined
  const assistant = composeAssistant({
    sessions: {
      newChat: () => undefined,
      tell: () => undefined,
      compacting: false,
      stop: () => undefined,
      wake: () => Promise.reject(new Error('only messages here')),
      message: (take, message): Promise<AssistantRun> => {
        const wake = take()!
        woke.push({ reason: wake.reason, message })
        return Promise.resolve({ sessionId: 's-1', wakeId: wake.id, reason: wake.reason, outcome: 'answered', text: 'Two Sessions wait for you.' })
      },
    },
    startWake: (handler) => {
      onWake = handler
      return {
        escalate: () => null,
        userMessage: () => {
          const wake: AssistantWake = { type: 'wake', id: 'user-1', reason: 'user', at: 0, items: [] }
          onWake(wake, () => undefined)
          return wake
        },
        stop: () => undefined,
      }
    },
    startClosedList: () => () => undefined,
  })
  return { assistant: assistant!, woke }
}

describe('the conversation of the section in the app', () => {
  beforeEach(() => {
    app.assistant = null
  })

  it('is refused while the Assistant is off', () => {
    expect(() => appAssistantWindow().send('hello')).toThrow(ASSISTANT_OFF)
  })

  it("goes to the Assistant's Session once it runs, and its answer shows in the section", async () => {
    const running = runningAssistant()
    app.assistant = running.assistant
    appAssistantWindow().send('What waits for me?')
    expect(running.woke).toEqual([{ reason: 'user', message: 'What waits for me?' }])
    await new Promise((done) => setTimeout(done, 0))
    const saved = JSON.parse(readFileSync(join(temp, 'assistant', 'window.json'), 'utf8')) as { conversation: { who: string; text: string; state: string }[] }
    // The last two: the section of the file keeps the messages of an earlier pass.
    expect(saved.conversation.slice(-2).map((message) => [message.who, message.text, message.state])).toEqual([
      ['you', 'What waits for me?', 'done'],
      ['assistant', 'Two Sessions wait for you.', 'done'],
    ])
  })
})

describe("the texts of the Assistant's wakes in the app", () => {
  it("a morning wake's text shows in the section's conversation while the section follows the runs", () => {
    const stop = followAssistantRuns(appAssistantWindow())
    for (const listener of app.runs) listener({ sessionId: 's-2', wakeId: 'wake-2', reason: 'morning', outcome: 'answered', text: 'Good morning. Nothing stopped.' })
    stop()
    expect(app.runs.size).toBe(0)
    const saved = JSON.parse(readFileSync(join(temp, 'assistant', 'window.json'), 'utf8')) as { conversation: { reason: string; text: string }[] }
    expect(saved.conversation.at(-1)).toMatchObject({ reason: 'morning', text: 'Good morning. Nothing stopped.' })
  })
})

describe('the compaction of the conversation in the app (worfy-polish ticket 371)', () => {
  it('the windows that follow the section hear of its start and its end, until the section stops', async () => {
    const stop = startAssistantWindow()
    const heard = vi.fn()
    const unsubscribe = appAssistantWindow().subscribe(heard)
    try {
      await new Promise((done) => setTimeout(done, 0))
      heard.mockClear()
      expect(app.compacting.size).toBe(1)
      for (const listener of app.compacting) listener()
      await Promise.resolve()
      expect(heard).toHaveBeenCalledOnce()
    } finally {
      unsubscribe()
      stop()
    }
    expect(app.compacting.size).toBe(0)
  })
})

describe('a question of Claude Code in the chat of the app (worfy-polish ticket 556)', () => {
  it('reaches the view and the windows that follow the section, and the answer given there reaches Claude Code', async () => {
    const stop = startAssistantWindow()
    const heard = vi.fn()
    const unsubscribe = appAssistantWindow().subscribe(heard)
    try {
      await new Promise((done) => setTimeout(done, 0))
      heard.mockClear()
      const asked = appChatQuestions().asker.ask({ toolName: 'Bash', toolUseId: 'toolu_1', input: { command: 'rm -rf *' }, remember: null, signal: new AbortController().signal, options: [{ id: 'allow', kind: 'allow', label: 'Allow' }, { id: 'deny', kind: 'deny', label: 'Deny' }] } as never)
      await vi.waitFor(() => expect(heard).toHaveBeenCalled())
      const [question] = appAssistantWindow().view().questions!
      const deny = question!.options.find((option) => option.kind === 'deny')!.id
      expect(appAssistantWindow().answerQuestion(question!.requestId, deny)).toBe(true)
      expect(await asked).toBe(deny)
      expect(appAssistantWindow().view()).not.toHaveProperty('questions')
    } finally {
      unsubscribe()
      stop()
    }
    heard.mockClear()
    void appChatQuestions().asker.ask({ toolName: 'Bash', toolUseId: 'toolu_2', input: {}, remember: null, signal: new AbortController().signal, options: [{ id: 'deny', kind: 'deny', label: 'Deny' }] } as never)
    await Promise.resolve()
    expect(heard).not.toHaveBeenCalled()
    appChatQuestions().cancel()
  })
})

describe('the Node of a started Session in the app (worfy-polish ticket 573)', () => {
  it('is there until it is deleted, archived or not, held by worfy or read from the file; the windows hear when it goes', async () => {
    vi.resetModules()
    const root = mkdtempSync(join(temp, 'nodes-'))
    vi.stubEnv('WORFY_DATA_DIR', root)
    const load = async () => ({
      window: await import('../../src/main/assistant/window/app'),
      projects: (await import('../../src/main/projects/store')).projectStore(),
      layout: (await import('../../src/main/layout/store')).layoutStore(),
    })
    const folder = mkdtempSync(join(temp, 'project-'))
    const { window, projects, layout } = await load()
    execFileSync('git', ['init', '--quiet', folder])
    const added = await projects.add(folder)
    if (added.status !== 'added') throw new Error('the Project was not added')
    const { id } = added.project
    mkdirSync(projects.dataDir(id), { recursive: true })
    const node = (nodeId: string) => ({ op: 'create' as const, node: { id: nodeId, kind: 'session', x: 0, y: 0, w: 100, h: 100, data: { origin: 'worfy' } } })
    for (const nodeId of ['n-1', 'n-2']) layout.apply(id, node(nodeId))
    layout.apply(id, { op: 'archive', batch: 'b-1', nodes: [{ id: 'n-2', rule: 'idle' }] })
    expect(['n-1', 'n-2', 'n-3'].map((nodeId) => window.appHasNode(id, nodeId))).toEqual([true, true, false])
    expect(window.appHasNode('no-such-project', 'n-1')).toBe(false)

    const stop = window.startAssistantWindow()
    const heard = vi.fn()
    const unsubscribe = window.appAssistantWindow().subscribe(heard)
    try {
      await new Promise((done) => setTimeout(done, 0))
      heard.mockClear()
      layout.apply(id, { op: 'move', id: 'n-1', x: 5, y: 5 })
      await Promise.resolve()
      expect(heard).not.toHaveBeenCalled()
      layout.apply(id, { op: 'remove', id: 'n-1' })
      await Promise.resolve()
      expect(heard).toHaveBeenCalledOnce()
    } finally {
      unsubscribe()
      stop()
    }
    expect(window.appHasNode(id, 'n-1')).toBe(false)
    expect(layout.flush(id)).toBeNull()

    // After a restart nobody opened the Project yet.
    vi.resetModules()
    const again = await load()
    expect(['n-1', 'n-2'].map((nodeId) => again.window.appHasNode(id, nodeId))).toEqual([false, true])
    expect(again.layout.peek(id)).toBeUndefined()
    // A Project that left worfy has no Canvas, though its folder of data stays.
    await again.projects.remove(id)
    expect([existsSync(join(again.projects.dataDir(id), 'layout.json')), again.window.appHasNode(id, 'n-2')]).toEqual([true, false])
  })
})

describe("the Assistant's share of the week in the app (worfy-limits-ledger ticket 10, Q8 (a))", () => {
  it('the section and Settings → Assistant take it from the last calibration of the Limits ledger, counting the calls since', async () => {
    // The usage ledger and the calibration begin anew at each pass, over a folder of its own.
    vi.resetModules()
    vi.stubEnv('WORFY_DATA_DIR', mkdtempSync(join(temp, 'share-')))
    const { appAssistantWindow } = await import('../../src/main/assistant/window/app')
    const { noteCalibration } = await import('../../src/main/usage/last-calibration')
    const { appAssistantUsage } = await import('../../src/main/assistant/budget/ledger')
    const { appAssistantSettings } = await import('../../src/main/assistant/settings/app')
    const now = Date.now()
    const resetsAt = Math.floor(now / 1000) + 3 * 24 * 3600
    const since = resetsAt * 1000 - 7 * 24 * 3600_000
    app.limits = { windows: { seven_day: { utilization: 0.4, resetsAt, status: null, receivedAt: now, source: 'sdk' } } }
    const call = { kind: 'conversation' as const, source: null, wakeId: null, model: 'claude-sonnet-5', usage: { inputTokens: 1, outputTokens: 1, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 } }
    appAssistantUsage().noteCall({ ...call, costUsd: 1 })
    // Before any calibration: cost-share, the Assistant's part of the cost worfy saw — all of it here.
    expect(appAssistantWindow().view().usage).toMatchObject({ sevenDay: 40, sevenDayMethod: 'cost-share' })
    // k = 0.05 of the week per API dollar, read when the Assistant had spent $1; $2 more since.
    noteCalibration({ estimate: true, utilization: 0.4, since, until: now - 60_000, weight: 8, k: 0.05, low: 0.049, high: 0.051, unreadable: 0 })
    appAssistantUsage().noteCall({ ...call, costUsd: 2 })
    expect(appAssistantWindow().view().usage).toMatchObject({ sevenDay: 15, sevenDayMethod: 'ledger' })
    expect(appAssistantSettings().view().usage.shares).toEqual([{ window: 'seven_day', utilization: 40, share: 15, method: 'ledger' }])
  })
})
