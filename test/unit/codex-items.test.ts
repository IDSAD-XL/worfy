// Codex's notifications and approvals as worfy's events (src/main/vendors/codex/items.ts, approvals.ts;
// worfy-multi-vendor ticket 20), on the records of the fake app-server's scripts
// (test/fixtures/codex-scripts/*.jsonl): each notification a script sends goes through the translator
// in order, and what comes out for each is compared whole. Nothing here starts a process.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isMcpCallTitle } from '../../src/shared/agent/codex-request'
import { agentEvent, isMainOnlyEvent, type AgentEvent } from '../../src/shared/agent/events'
import { PermissionGate } from '../../src/main/agent/permissions'
import { approvalAsk, CODEX_APPROVAL_OPTIONS, decisionOf, isApprovalRequest, isMcpToolApproval, MCP_INPUT_DECLINED, mcpToolAsk, mcpToolResponse, parkedCard, type CodexApprovalRequest, type McpCall, type McpElicitation } from '../../src/main/vendors/codex/approvals'
import { boundedText, CodexItems, contextUsageOf, CUT_OFF_TEXT, ERROR_TEXT_LIMIT, toolResult, toolUse, type CodexTurnContext, type CodexUsageRecord } from '../../src/main/vendors/codex/items'
import type { ServerNotification } from '../../src/main/vendors/codex/protocol/ts/ServerNotification'
import type { ServerRequest } from '../../src/main/vendors/codex/protocol/ts/ServerRequest'
import type { ThreadItem } from '../../src/main/vendors/codex/protocol/ts/v2/ThreadItem'
import { codexAjv } from '../../src/main/vendors/codex/schema'
import { exitText, userInput } from '../../src/main/vendors/codex/session'
import { turnFailureKind } from '../../src/shared/agent/turn-failure'

const SCRIPTS = join(import.meta.dirname, '..', 'fixtures', 'codex-scripts')
/** The recordings of the live pinned Codex (scripts/codex-capture.mjs): the same line shape as the scripts. */
const RECORDINGS = join(import.meta.dirname, '..', 'fixtures', 'codex-messages')

interface Step {
  notify?: string
  request?: string
  params?: unknown
  /** What a recorded request was answered with. */
  answer?: unknown
}

const steps = (script: string, folder = SCRIPTS): Step[] =>
  readFileSync(join(folder, `${script}.jsonl`), 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as Step)

const notificationsOf = (script: string, folder = SCRIPTS): ServerNotification[] =>
  steps(script, folder).flatMap((step) => (step.notify === undefined ? [] : [{ method: step.notify, params: step.params } as ServerNotification]))

const CONTEXT: CodexTurnContext = {
  threadId: () => 'thr_fake_1',
  cwd: () => '/fake/project',
  version: () => '0.166.0',
  model: () => 'gpt-5.5-codex',
  preset: () => 'auto',
}

/** Each notification of `notifications` with the events it gave, through one translator. */
function play(notifications: readonly ServerNotification[]): [string, AgentEvent[]][] {
  const items = new CodexItems(CONTEXT)
  return notifications.map((notification) => [notification.method, items.take(notification)])
}

const INIT: AgentEvent = {
  type: 'init',
  sdkSessionId: 'thr_fake_1',
  model: 'gpt-5.5-codex',
  permissionMode: 'auto',
  apiKeySource: 'none',
  cwd: '/fake/project',
  claudeCodeVersion: '0.166.0',
  slashCommands: [],
}

const NO_USAGE = { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 }

const result = (fields: Partial<Extract<AgentEvent, { type: 'result' }>>): AgentEvent => ({
  type: 'result',
  subtype: 'success',
  isError: false,
  error: null,
  text: null,
  costUsd: 0,
  durationMs: 3000,
  numTurns: 1,
  usage: NO_USAGE,
  terminalReason: 'completed',
  interrupted: false,
  ...fields,
})

describe('the events of a turn (items.ts), on the scripts of the fake', () => {
  it('turn: init, the message in deltas and whole, the context, and the result with the answer and the usage of the last request', () => {
    expect(play(notificationsOf('turn'))).toEqual([
      ['thread/started', []],
      ['turn/started', [INIT]],
      ['item/started', []],
      ['item/agentMessage/delta', [{ type: 'delta', kind: 'text', text: 'Hello', parentToolUseId: null }]],
      ['item/agentMessage/delta', [{ type: 'delta', kind: 'text', text: ' from the fake Codex.', parentToolUseId: null }]],
      ['item/completed', [{ type: 'text', text: 'Hello from the fake Codex.', messageId: 'msg_1', parentToolUseId: null, synthetic: false }]],
      ['thread/tokenUsage/updated', [{ type: 'context', usage: { percentage: 0, totalTokens: 1240, windowTokens: 272000, autoCompactThreshold: null, autoCompactEnabled: false } }]],
      ['turn/completed', [result({ text: 'Hello from the fake Codex.', usage: { inputTokens: 1200, outputTokens: 40, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 } })]],
    ])
  })

  it('review: the exitedReviewMode item of /review is a text event and the answer of the turn\'s result', () => {
    const review = (id: string, text: string): AgentEvent => ({ type: 'text', text, messageId: id, parentToolUseId: null, synthetic: false })
    const entered: [string, AgentEvent[]][] = [['item/started', []], ['item/completed', [{ type: 'unknown', sdkType: 'item/enteredReviewMode' }]]]
    expect(play(notificationsOf('review'))).toEqual([
      ['thread/started', []],
      ...entered,
      ['turn/started', [INIT]],
      ['item/started', []],
      ['item/completed', [review('review_r1', 'No problems in the uncommitted changes.')]],
      // Codex says the review again as an agent message: it is shown once.
      ['item/started', []],
      ['item/completed', []],
      ['turn/completed', [result({ text: 'No problems in the uncommitted changes.' })]],
      ...entered,
      ['turn/started', [INIT]],
      ['item/started', []],
      ['item/completed', [review('review_r2', 'The tests miss the empty case.')]],
      ['item/started', []],
      ['item/completed', []],
      ['turn/completed', [result({ text: 'The tests miss the empty case.' })]],
    ])
  })

  // worfy-polish ticket 434: a live /review names two turns, its own and the one Codex runs inside it (rootTurnId).
  it('the recorded /review: its text once, one result, and the turn turn/started names is the review\'s', () => {
    const recorded = notificationsOf('review', RECORDINGS)
    const thread = (steps('review', RECORDINGS)[0] as { result?: { reviewThreadId?: string } }).result?.reviewThreadId
    const own = recorded.filter((notification) => (notification.params as { threadId?: string }).threadId === thread)
    const items = new CodexItems(CONTEXT)
    const events = own.flatMap((notification) => items.take(notification))
    expect(events.filter((event) => event.type === 'text')).toHaveLength(1)
    expect(events.filter((event) => event.type === 'result')).toEqual([result({ text: expect.stringMatching(/^The changes add simple text files/) as string, durationMs: 10857 })])
    const turns = own.flatMap((notification) => (notification.method === 'turn/started' || notification.method === 'turn/completed' ? [notification.params.turn.id] : []))
    expect(new Set(turns).size).toBe(2)
    expect(turns.map((id) => items.turnOf(id))).toEqual([turns[1], turns[1]])
    expect(items.lastEnded).toBe(turns[1])
  })

  describe('a review and the turn inside it', () => {
    const turn = (method: 'turn/started' | 'turn/completed', id: string, rootTurnId: string): ServerNotification =>
      ({ method, params: { threadId: 'thr_fake_1', turn: { id, rootTurnId, items: [], status: method === 'turn/started' ? 'inProgress' : 'completed', durationMs: 3000 } } }) as unknown as ServerNotification
    const item = (method: 'item/started' | 'item/completed', turnId: string, fields: Record<string, unknown>): ServerNotification => ({ method, params: { threadId: 'thr_fake_1', turnId, item: fields } }) as unknown as ServerNotification
    const failed = (turnId: string): ServerNotification =>
      ({ method: 'error', params: { threadId: 'thr_fake_1', turnId, willRetry: false, error: { message: 'busy', codexErrorInfo: 'serverOverloaded', additionalDetails: null } } }) as unknown as ServerNotification
    const begun = [item('item/started', 'r', { type: 'enteredReviewMode', id: 'e', review: 'current changes' }), turn('turn/started', 'inner', 'r')]
    const kinds = (notifications: readonly ServerNotification[]): string[] => play(notifications).flatMap(([, events]) => events.map((event) => (event.type === 'result' ? `result ${event.terminalReason}` : event.type)))

    it('an error that names the inner turn ends the review once, whichever turn/completed follows', () => {
      expect(kinds([...begun, failed('inner'), turn('turn/completed', 'inner', 'r'), turn('turn/completed', 'r', 'r')])).toEqual(['init', 'result serverOverloaded'])
      expect(kinds([...begun, turn('turn/completed', 'inner', 'r'), turn('turn/completed', 'r', 'r')])).toEqual(['init', 'result completed'])
    })

    it('what comes late for the inner turn of a finished review ends no later turn, a second review neither', () => {
      const over = [...begun, turn('turn/completed', 'r', 'r')]
      const late = [turn('turn/completed', 'inner', 'r'), failed('inner')]
      expect(kinds([...over, turn('turn/started', 'next', 'next'), ...late])).toEqual(['init', 'result completed', 'init'])
      expect(kinds([...over, item('item/started', 'r2', { type: 'enteredReviewMode', id: 'e2', review: 'x' }), ...late])).toEqual(['init', 'result completed'])
    })

    it('the inner turn that starts before Codex says the review began is the review\'s, and its late end ends no later turn', () => {
      const early = [turn('turn/started', 'inner', 'r'), item('item/started', 'r', { type: 'enteredReviewMode', id: 'e', review: 'x' })]
      expect(kinds([...early, turn('turn/completed', 'r', 'r'), turn('turn/started', 'next', 'next'), turn('turn/completed', 'inner', 'r')])).toEqual(['init', 'result completed', 'init'])
    })

    it('lateInner: only a turn whose root is a review that is over', () => {
      const items = new CodexItems(CONTEXT)
      const started = (id: string, root: string | null) => ({ id, rootTurnId: root, items: [], status: 'inProgress' }) as unknown as Parameters<CodexItems['lateInner']>[0]
      items.reviewStarted('r')
      expect(items.lateInner(started('inner', 'r'))).toBe(false)
      items.take(turn('turn/completed', 'r', 'r'))
      expect([started('r', 'r'), started('own', null), started('child', 'other'), started('late', 'r')].map((each) => items.lateInner(each))).toEqual([false, false, false, true])
      expect(items.turnOf('late')).toBe('r')
    })

    it('a turn outside a review is its own, whatever its root', () => {
      const items = new CodexItems(CONTEXT)
      for (const notification of [turn('turn/started', 'child', 'root'), ...begun, turn('turn/completed', 'r', 'r'), turn('turn/started', 'later', 'r')]) items.take(notification)
      expect(['child', 'inner', 'later'].map((id) => items.turnOf(id))).toEqual(['child', 'r', 'later'])
    })

    it('an agent message that says something else than the review is shown', () => {
      const said = (turnId: string, id: string, text: string) => item('item/completed', turnId, { type: 'agentMessage', id, text })
      const exited = item('item/completed', 'r', { type: 'exitedReviewMode', id: 'x', review: 'Fine.' })
      const texts = (notifications: readonly ServerNotification[]) => play(notifications).flatMap(([, events]) => events.flatMap((event) => (event.type === 'text' ? [event.messageId] : [])))
      expect(texts([...begun, exited, said('r', 'same', 'Fine.'), said('r', 'other', 'Run it again.')])).toEqual(['x', 'other'])
      // The same words in the turn after the review are that turn's answer.
      expect(texts([...begun, exited, turn('turn/completed', 'r', 'r'), said('next', 'answer', 'Fine.')])).toEqual(['x', 'answer'])
    })
  })

  it('items: reasoning → thinking; MCP tools, a command and a file change → tool_use and tool_result; a plan and an unknown notification → unknown', () => {
    expect(play(notificationsOf('items'))).toEqual([
      ['thread/started', []],
      ['turn/started', [INIT]],
      ['item/started', []],
      ['item/reasoning/summaryTextDelta', [{ type: 'delta', kind: 'thinking', text: 'Looking at the files', parentToolUseId: null }]],
      ['item/completed', [{ type: 'thinking', text: 'Looking at the files', messageId: 'rs_1', parentToolUseId: null }]],
      ['item/started', [{ type: 'tool_use', id: 'mcp_1', name: 'mcp__docs__search', input: { query: 'limits' }, parentToolUseId: null }]],
      ['item/completed', [{ type: 'tool_result', toolUseId: 'mcp_1', content: 'Two windows.', isError: false, parentToolUseId: null }]],
      ['item/started', [{ type: 'tool_use', id: 'mcp_2', name: 'mcp__docs__fetch', input: { url: 'https://example.com' }, parentToolUseId: null }]],
      ['item/completed', [{ type: 'tool_result', toolUseId: 'mcp_2', content: 'the server is not running', isError: true, parentToolUseId: null }]],
      [
        'item/completed',
        [
          { type: 'tool_use', id: 'cmd_2', name: 'commandExecution', input: { command: 'pnpm lint', cwd: '/fake/project' }, parentToolUseId: null },
          { type: 'tool_result', toolUseId: 'cmd_2', content: '1 problem\n', isError: true, parentToolUseId: null },
        ],
      ],
      [
        'item/completed',
        [
          { type: 'tool_use', id: 'patch_2', name: 'fileChange', input: { changes: [{ path: '/fake/project/notes.md', kind: { type: 'add' }, diff: '+hello\n' }] }, parentToolUseId: null },
          { type: 'tool_result', toolUseId: 'patch_2', content: 'add /fake/project/notes.md', isError: true, parentToolUseId: null },
        ],
      ],
      ['item/completed', [{ type: 'unknown', sdkType: 'item/plan' }]],
      ['turn/plan/updated', [{ type: 'unknown', sdkType: 'turn/plan/updated' }]],
      ['item/started', []],
      ['item/agentMessage/delta', [{ type: 'delta', kind: 'text', text: 'Two windows.', parentToolUseId: null }]],
      ['item/completed', [{ type: 'text', text: 'Two windows.', messageId: 'msg_1', parentToolUseId: null, synthetic: false }]],
      ['thread/tokenUsage/updated', [{ type: 'context', usage: { percentage: 20, totalTokens: 40120, windowTokens: 200000, autoCompactThreshold: null, autoCompactEnabled: false } }]],
      ['turn/completed', [result({ text: 'Two windows.', usage: { inputTokens: 40000, outputTokens: 120, cacheCreationInputTokens: 500, cacheReadInputTokens: 30000 } })]],
    ])
  })

  it('approval: a command and a file change, each a tool_use when it starts and a tool_result when it completes', () => {
    const tools = play(notificationsOf('approval')).filter(([method]) => method.startsWith('item/') && method !== 'item/agentMessage/delta')
    expect(tools.slice(0, 4)).toEqual([
      ['item/started', [{ type: 'tool_use', id: 'cmd_1', name: 'commandExecution', input: { command: 'pnpm test', cwd: '/fake/project' }, parentToolUseId: null }]],
      ['item/completed', [{ type: 'tool_result', toolUseId: 'cmd_1', content: 'all tests passed\n', isError: false, parentToolUseId: null }]],
      [
        'item/started',
        [{ type: 'tool_use', id: 'patch_1', name: 'fileChange', input: { changes: [{ path: '/fake/project/README.md', kind: { type: 'update', move_path: null }, diff: '@@ -1 +1 @@\n-old\n+new\n' }] }, parentToolUseId: null }],
      ],
      ['item/completed', [{ type: 'tool_result', toolUseId: 'patch_1', content: 'update /fake/project/README.md', isError: false, parentToolUseId: null }]],
    ])
  })

  it('interrupt: an interrupted turn is a result with its text, marked interrupted', () => {
    expect(play(notificationsOf('interrupt')).at(-1)).toEqual([
      'turn/completed',
      [result({ subtype: 'interrupted', isError: true, error: 'The turn was interrupted.', terminalReason: 'interrupted', interrupted: true })],
    ])
  })

  it('turn-failed: an error Codex retries is a notice; one it does not is the result with the error, and the failed turn after it gives no second one', () => {
    expect(play(notificationsOf('turn-failed')).slice(2)).toEqual([
      ['error', [{ type: 'notice', kind: 'notification', text: 'Codex: Reconnecting 1/5 It tries again.' }]],
      [
        'error',
        [result({ subtype: 'error', isError: true, error: 'The model is overloaded.\nTry again in a minute.', durationMs: 0, terminalReason: 'serverOverloaded' })],
      ],
      ['turn/completed', []],
    ])
  })

  it('a failed turn with no error before it is the result with the turn\'s error', () => {
    const failedTurn = notificationsOf('turn-failed').filter((notification) => notification.method !== 'error')
    expect(play(failedTurn).at(-1)).toEqual([
      'turn/completed',
      [result({ subtype: 'error', isError: true, error: 'The model is overloaded.\nTry again in a minute.', terminalReason: 'serverOverloaded' })],
    ])
  })

  it('every event of every script passes the schema of worfy\'s events', () => {
    for (const script of ['turn', 'items', 'approval', 'interrupt', 'steer', 'turn-failed', 'resume', 'settings', 'approval-interrupt']) {
      for (const [, events] of play(notificationsOf(script))) for (const event of events) expect(agentEvent.parse(event)).toEqual(event)
    }
  })
})

describe('the events of a turn: what the scripts do not play', () => {
  const turnCompleted = (turn: Record<string, unknown>): ServerNotification => ({ method: 'turn/completed', params: { threadId: 'thr_fake_1', turn: { id: 'turn_9', items: [], ...turn } } }) as unknown as ServerNotification

  it('a failed turn without any error text, and an interrupted one with Codex\'s, keep their own words', () => {
    expect(play([turnCompleted({ status: 'failed', error: null })])[0]?.[1]).toEqual([result({ subtype: 'error', isError: true, error: 'The turn failed.', durationMs: 0, terminalReason: 'failed' })])
    expect(play([turnCompleted({ status: 'interrupted', error: { message: 'Stopped by the user.', codexErrorInfo: null } })])[0]?.[1]).toEqual([
      result({ subtype: 'interrupted', isError: true, error: 'Stopped by the user.', durationMs: 0, terminalReason: 'interrupted', interrupted: true }),
    ])
  })

  it('names an error of a kind with fields by its key and its HTTP status (worfy-retry ticket 08), and a failed turn of no kind "failed"', () => {
    const error = { message: 'No connection.', codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 503 } }, additionalDetails: '  ' }
    expect(play([turnCompleted({ status: 'failed', error })])[0]?.[1]).toEqual([result({ subtype: 'error', isError: true, error: 'No connection.', durationMs: 0, terminalReason: 'httpConnectionFailed:503' })])
    const reasonOf = (codexErrorInfo: unknown): unknown => (play([turnCompleted({ status: 'failed', error: { message: 'x', codexErrorInfo } })])[0]?.[1][0] as { terminalReason?: unknown }).terminalReason
    expect(reasonOf({ responseTooManyFailedAttempts: { httpStatusCode: 429 } })).toBe('responseTooManyFailedAttempts:429')
    expect(reasonOf({ responseStreamDisconnected: { httpStatusCode: null } })).toBe('responseStreamDisconnected')
    expect(reasonOf({ responseStreamConnectionFailed: {} })).toBe('responseStreamConnectionFailed')
    expect(reasonOf({ activeTurnNotSteerable: { turnKind: 'review' } })).toBe('activeTurnNotSteerable')
    expect(reasonOf('serverOverloaded')).toBe('serverOverloaded')
    const detailsOnly = { message: ' ', codexErrorInfo: {}, additionalDetails: 'Only details.' }
    expect(play([turnCompleted({ status: 'failed', error: detailsOnly, durationMs: 12 })])[0]?.[1]).toEqual([result({ subtype: 'error', isError: true, error: 'Only details.', durationMs: 12, terminalReason: 'failed' })])
  })

  it('an error without any text says that Codex reported one; an error of a turn already ended gives nothing', () => {
    const error = (turnId: string): ServerNotification => ({ method: 'error', params: { threadId: 'thr_fake_1', turnId, willRetry: false, error: { message: '', codexErrorInfo: null } } }) as ServerNotification
    const events = play([error('turn_1'), error('turn_1')])
    expect(events[0]?.[1]).toEqual([result({ subtype: 'error', isError: true, error: 'Codex reported an error.', durationMs: 0, terminalReason: 'error' })])
    expect(events[1]?.[1]).toEqual([])
  })

  it('a turn/completed in a status worfy does not know still ends the turn: its answer, or its error (worfy-multi-vendor ticket 47)', () => {
    expect(play([turnCompleted({ status: 'paused' })])[0]?.[1]).toEqual([result({ durationMs: 0, terminalReason: 'paused' })])
    expect(play([turnCompleted({ status: 'inProgress', error: { message: 'Lost the stream.', codexErrorInfo: 'responseStreamDisconnected' } })])[0]?.[1]).toEqual([
      result({ subtype: 'error', isError: true, error: 'Lost the stream.', durationMs: 0, terminalReason: 'responseStreamDisconnected' }),
    ])
  })

  it('the live failed turn of 0.166.0: the thread\'s systemError comes first and gives nothing; the error ends the turn with Codex\'s words and kind, its turn/completed gives no second result', () => {
    const events = play(notificationsOf('turn-failed', RECORDINGS).filter((notification) => (notification.params as { threadId?: string } | undefined)?.threadId !== undefined))
    const order = events.map(([method]) => method).filter((method) => ['thread/status/changed', 'error', 'turn/completed'].includes(method))
    expect(order.slice(-3)).toEqual(['thread/status/changed', 'error', 'turn/completed'])
    const results = events.flatMap(([, given]) => given).filter((event): event is Extract<AgentEvent, { type: 'result' }> => event.type === 'result')
    expect(results).toHaveLength(1)
    const end = results[0] as Extract<AgentEvent, { type: 'result' }>
    expect(end).toMatchObject({
      subtype: 'error',
      isError: true,
      error: "The 'worfy-capture-no-such-model' model is not supported when using Codex with a ChatGPT account.",
      terminalReason: 'modelNotFound',
      interrupted: false,
    })
    expect(events.find(([method]) => method === 'error')?.[1]).toEqual([end])
    // Auto-continue reads the kind of the error, not a system error of the thread: not a temporary failure, as before.
    expect(turnFailureKind({ vendor: 'codex', isError: end.isError, interrupted: end.interrupted, error: end.error, terminalReason: end.terminalReason })).toEqual({ kind: 'other' })
  })

  it('a thread status gives nothing: neither systemError nor idle ends a turn by itself', () => {
    const status = (type: string): ServerNotification => ({ method: 'thread/status/changed', params: { threadId: 'thr_fake_1', status: { type } } }) as unknown as ServerNotification
    expect(play([status('systemError'), status('idle')])).toEqual([
      ['thread/status/changed', []],
      ['thread/status/changed', []],
    ])
  })

  it('names the turn each result ended, whichever notification gave it', () => {
    const items = new CodexItems(CONTEXT)
    expect(items.lastEnded).toBeNull()
    items.take(turnCompleted({ status: 'completed' }))
    expect(items.lastEnded).toBe('turn_9')
    items.take({ method: 'error', params: { threadId: 'thr_fake_1', turnId: 'turn_10', willRetry: false, error: { message: 'x', codexErrorInfo: null } } } as ServerNotification)
    expect(items.lastEnded).toBe('turn_10')
  })

  it('a Stop hook is a hook event while it runs; a run that ends silent closes it, one that said something is shown; other silent runs show nothing; every run is a sign of life', () => {
    const run = (fields: Record<string, unknown>) => ({
      id: 'stop:0:/codex/plugins/worfy/hooks/hooks.json',
      eventName: 'stop',
      handlerType: 'command',
      executionMode: 'sync',
      scope: 'turn',
      sourcePath: '/codex/plugins/worfy/hooks/hooks.json',
      source: 'plugin',
      displayOrder: 0,
      status: 'running',
      statusMessage: null,
      startedAt: 1793000000,
      completedAt: null,
      durationMs: null,
      entries: [],
      ...fields,
    })
    const hook = (method: 'hook/started' | 'hook/completed', fields: Record<string, unknown> = {}): ServerNotification =>
      ({ method, params: { threadId: 'thr_fake_1', turnId: 'turn_1', run: run(fields) } }) as unknown as ServerNotification
    const shown = (outcome: string, stdout = '', stderr = '', hookEvent = 'Stop', hookName = 'stop:0:/codex/plugins/worfy/hooks/hooks.json'): AgentEvent => ({ type: 'hook', hookEvent, hookName, exitCode: null, outcome, stdout, stderr })
    // The sign of life of a run (worfy-stuck-agents ticket 03): its start and its end, whichever hook it is.
    const alive = (phase: 'running' | 'ended', id = 'stop:0:/codex/plugins/worfy/hooks/hooks.json'): AgentEvent => ({ type: 'alive', hook: { id, phase } })
    expect(
      play([
        hook('hook/started'),
        hook('hook/completed', { status: 'completed' }),
        hook('hook/started'),
        hook('hook/completed', { status: 'blocked', entries: [{ kind: 'stop', text: '[gate] red (fast): lint' }, { kind: 'context', text: 'Fix the lint first.' }] }),
        hook('hook/started', { id: 'pre:1', eventName: 'preToolUse' }),
        hook('hook/completed', { id: 'pre:1', eventName: 'preToolUse', status: 'completed' }),
        hook('hook/completed', { id: 'pre:2', eventName: 'preToolUse', status: 'failed' }),
      ]),
    ).toEqual([
      ['hook/started', [alive('running'), shown('running')]],
      ['hook/completed', [alive('ended'), shown('completed')]],
      ['hook/started', [alive('running'), shown('running')]],
      ['hook/completed', [alive('ended'), shown('blocked', 'Fix the lint first.', '[gate] red (fast): lint')]],
      ['hook/started', [alive('running', 'pre:1')]],
      ['hook/completed', [alive('ended', 'pre:1')]],
      ['hook/completed', [alive('ended', 'pre:2'), shown('failed', '', '', 'PreToolUse', 'pre:2')]],
    ])
  })

  it('the run of a hook other than Stop is a sign of life that stays in main (worfy-stuck-agents ticket 03)', () => {
    const notification = (method: 'hook/started' | 'hook/completed', status: string): ServerNotification =>
      ({
        method,
        params: {
          threadId: 'thr_fake_1',
          turnId: 'turn_1',
          run: {
            id: 'post:3',
            eventName: 'postToolUse',
            handlerType: 'command',
            executionMode: 'sync',
            scope: 'turn',
            sourcePath: '/codex/plugins/worfy/hooks/hooks.json',
            source: 'plugin',
            displayOrder: 3,
            status,
            statusMessage: null,
            startedAt: 1793000000,
            completedAt: null,
            durationMs: null,
            entries: [],
          },
        },
      }) as unknown as ServerNotification
    const events = play([notification('hook/started', 'running'), notification('hook/completed', 'completed')]).flatMap(([, each]) => each)
    expect(events).toEqual([
      { type: 'alive', hook: { id: 'post:3', phase: 'running' } },
      { type: 'alive', hook: { id: 'post:3', phase: 'ended' } },
    ])
    for (const event of events) expect(isMainOnlyEvent(event)).toBe(true)
  })

  it('a reasoning item without a summary gives nothing; empty parts of a summary are left out', () => {
    const reasoning = (summary: string[]): ServerNotification =>
      ({ method: 'item/completed', params: { threadId: 'thr_fake_1', turnId: 'turn_1', completedAtMs: 1, item: { type: 'reasoning', id: 'rs', summary, content: ['raw'] } } }) as ServerNotification
    expect(play([reasoning([]), reasoning(['First', ' ', 'Second'])]).map(([, events]) => events)).toEqual([[], [{ type: 'thinking', text: 'First\n\nSecond', messageId: 'rs', parentToolUseId: null }]])
  })

  it('a user message item gives nothing: the Session gave the prompt itself', () => {
    const user = { method: 'item/completed', params: { threadId: 'thr_fake_1', turnId: 'turn_1', completedAtMs: 1, item: { type: 'userMessage', id: 'u', content: [] } } } as unknown as ServerNotification
    expect(play([user])[0]?.[1]).toEqual([])
  })

  it('the result of a turn carries only its own answer and usage, not those of the turn before', () => {
    const items = new CodexItems(CONTEXT)
    for (const notification of notificationsOf('turn')) items.take(notification)
    expect(items.take(turnCompleted({ status: 'completed' }))).toEqual([result({ durationMs: 0 })])
  })

  it('keeps a tool item while it runs, and forgets it once it completes', () => {
    const items = new CodexItems(CONTEXT)
    const [started, completed] = notificationsOf('approval').filter((notification) => notification.method === 'item/started' || notification.method === 'item/completed')
    items.take(started as ServerNotification)
    expect(items.item('cmd_1')).toMatchObject({ type: 'commandExecution', command: 'pnpm test' })
    items.take(completed as ServerNotification)
    expect(items.item('cmd_1')).toBeUndefined()
    const message = notificationsOf('turn').find((notification) => notification.method === 'item/started') as ServerNotification
    items.take(message)
    expect(items.item('msg_1')).toBeUndefined()
  })

  it('follows another thread\'s tool items the same way, so their approvals find them', () => {
    const items = new CodexItems(CONTEXT)
    const [started, completed] = notificationsOf('approval').filter((notification) => notification.method === 'item/started' || notification.method === 'item/completed')
    items.follow(started as ServerNotification)
    expect(items.item('cmd_1')).toMatchObject({ type: 'commandExecution', command: 'pnpm test' })
    items.follow(completed as ServerNotification)
    expect(items.item('cmd_1')).toBeUndefined()
    items.follow(notificationsOf('turn').find((notification) => notification.method === 'item/started') as ServerNotification)
    expect(items.item('msg_1')).toBeUndefined()
    // What it followed is not the thread's own: its own item is a call of the Session's thread, as before.
    expect(items.take(completed as ServerNotification)).toEqual([expect.objectContaining({ type: 'tool_use', id: 'cmd_1', parentToolUseId: null }), expect.objectContaining({ type: 'tool_result', toolUseId: 'cmd_1', parentToolUseId: null })])
  })

  // worfy-agent-activity ticket 04, by the spike of ticket 01: a Subagent's steps are the tool items of its thread, which
  // come on the Session's own connection. They go out as that Subagent's calls — `parentToolUseId` is its thread's id,
  // which its Node and rail row know it by (subagents.ts, `agentId`) — and the status line names them.
  it('gives a Subagent\'s tool items as its steps: a tool_use when one starts and a tool_result when it completes, named by its thread', () => {
    const items = new CodexItems(CONTEXT)
    const sub = notificationsOf('subagent-approval').filter((notification) => (notification.params as { threadId?: unknown }).threadId === 'thr_sub_1')
    const [started, completed] = sub.filter((notification) => notification.method === 'item/started' || notification.method === 'item/completed')
    expect(items.follow(started as ServerNotification)).toEqual([
      { type: 'tool_use', id: 'patch_sub_1', name: 'fileChange', input: { changes: [{ path: '/fake/project/sub.md', kind: { type: 'add' }, diff: '+written by the Subagent\n' }] }, parentToolUseId: 'thr_sub_1' },
    ])
    expect(items.follow(completed as ServerNotification)).toEqual([{ type: 'tool_result', toolUseId: 'patch_sub_1', content: 'add /fake/project/sub.md', isError: false, parentToolUseId: 'thr_sub_1' }])
    // A tool item that completes without having started gives both then; anything but its tools, and its turn's end, give none.
    const command = itemStarted('thr_sub_1', { type: 'commandExecution', id: 'cmd_sub_2', command: 'ls', cwd: '/fake/project', status: 'completed', aggregatedOutput: 'a', exitCode: 0, commandActions: [] })
    expect(items.follow({ ...command, method: 'item/completed' } as ServerNotification)).toEqual([
      { type: 'tool_use', id: 'cmd_sub_2', name: 'commandExecution', input: { command: 'ls', cwd: '/fake/project' }, parentToolUseId: 'thr_sub_1' },
      { type: 'tool_result', toolUseId: 'cmd_sub_2', content: 'a', isError: false, parentToolUseId: 'thr_sub_1' },
    ])
    // An MCP call of the Subagent is a step too, named as the Session's own MCP calls are.
    expect(items.follow(itemStarted('thr_sub_1', { type: 'mcpToolCall', id: 'mcp_sub_1', server: 'qmd', tool: 'query', status: 'inProgress', arguments: { query: 'status line' }, result: null, error: null }))).toEqual([
      { type: 'tool_use', id: 'mcp_sub_1', name: 'mcp__qmd__query', input: { query: 'status line' }, parentToolUseId: 'thr_sub_1' },
    ])
    expect(items.follow(itemStarted('thr_sub_1', { type: 'agentMessage', id: 'msg_sub', text: '' }))).toEqual([])
    expect(items.follow(itemStarted('thr_sub_1', { type: 'collabAgentToolCall', id: 'collab_sub', tool: 'wait', status: 'inProgress', senderThreadId: 'thr_sub_1', receiverThreadIds: [], prompt: null, agentsStates: {} }))).toEqual([])
    expect(items.follow(sub.find((notification) => notification.method === 'turn/completed') as ServerNotification)).toEqual([])
    for (const event of [...items.follow(started as ServerNotification), ...items.follow(completed as ServerNotification)]) expect(agentEvent.safeParse(event).success).toBe(true)
  })

  // The line these steps give (agent-status.ts) is the renderer's: test/unit/subagent-nodes.test.tsx draws it on the
  // Node of a Codex Subagent from such events.
  it('the live recording: the Subagent\'s file change and command come out as its steps, in order, by its thread; the Session\'s own events are as before', () => {
    const notifications = notificationsOf('subagent', RECORDINGS)
    const thread = sessionThreadOf(notifications)
    const routed = (follow: boolean): AgentEvent[] => {
      const items = new CodexItems({ ...CONTEXT, threadId: () => thread })
      return notifications.flatMap((notification) => {
        const of = (notification.params as { threadId?: unknown } | undefined)?.threadId
        if (typeof of !== 'string' || of === thread) return items.take(notification)
        const steps = items.follow(notification)
        return follow ? steps : []
      })
    }
    const events = routed(true)
    const steps = events.filter((event) => 'parentToolUseId' in event && event.parentToolUseId !== null)
    expect(steps.map((event) => [event.type, event.type === 'tool_use' ? event.name : event.type === 'tool_result' ? event.toolUseId : null, (event as { parentToolUseId: string }).parentToolUseId])).toEqual([
      ['tool_use', 'fileChange', SUBAGENT_THREAD],
      ['tool_result', 'exec-7ede0dcf-f7df-4f9f-824b-3c7ea69ac361', SUBAGENT_THREAD],
      ['tool_use', 'commandExecution', SUBAGENT_THREAD],
      ['tool_result', 'exec-c856001a-ac70-40c2-8df1-07ff1a27d26d', SUBAGENT_THREAD],
    ])
    expect(steps[0]).toMatchObject({ input: { changes: [{ path: '/capture/project/sub.txt' }] } })
    expect(steps[2]).toMatchObject({ input: { command: '/bin/zsh -lc ls', cwd: '/capture/project' } })
    // Without them, the Session's own events are exactly what they were before the Subagent's steps came out.
    expect(events.filter((event) => !steps.includes(event))).toEqual(routed(false))
  })
})

/** The Subagent's thread of the live recording (subagent.jsonl:48, `agentThreadId`). */
const SUBAGENT_THREAD = '01a19fd3-0fd4-7781-a1a0-c036ecb09e8e'

/**
 * The usage records of `notifications` (worfy-limits-ledger ticket 06), routed as the Codex Session routes them
 * (session.ts): the notifications of `thread` to take(), another thread's to follow(). The parent runs `model`.
 */
function usageOf(notifications: readonly ServerNotification[], thread: string, model = 'parent-model'): CodexUsageRecord[] {
  const records: CodexUsageRecord[] = []
  const items = new CodexItems({ ...CONTEXT, threadId: () => thread, model: () => model, onUsage: (record) => records.push(record) })
  for (const notification of notifications) {
    const of = (notification.params as { threadId?: unknown }).threadId
    if (typeof of === 'string' && of !== thread) items.follow(notification)
    else items.take(notification)
  }
  return records
}

/** The thread of the first turn of a recording: the Session's own. */
const sessionThreadOf = (notifications: readonly ServerNotification[]): string => {
  const first = notifications.find((notification) => notification.method === 'turn/started')
  return (first?.params as { threadId: string }).threadId
}

const tokenUsage = (thread: string, turn: string, last: { input: number; cached: number; write: number; output: number }, total: number): ServerNotification =>
  ({
    method: 'thread/tokenUsage/updated',
    params: {
      threadId: thread,
      turnId: turn,
      tokenUsage: {
        modelContextWindow: 272000,
        last: { inputTokens: last.input, cachedInputTokens: last.cached, cacheWriteInputTokens: last.write, outputTokens: last.output, reasoningOutputTokens: 0, totalTokens: last.input + last.output },
        total: { inputTokens: total, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0, totalTokens: total },
      },
    },
  }) as ServerNotification

const turnStarted = (thread: string, turn: string): ServerNotification => ({ method: 'turn/started', params: { threadId: thread, turn: { id: turn, items: [], status: 'inProgress', startedAt: 1 } } }) as unknown as ServerNotification

const itemStarted = (thread: string, item: Record<string, unknown>): ServerNotification => ({ method: 'item/started', params: { threadId: thread, turnId: 'turn_1', startedAtMs: 1, item } }) as ServerNotification

describe('a call whose end Codex never sends (worfy-polish ticket 529)', () => {
  const turnOver = (status: string, thread = 'thr_fake_1'): ServerNotification => ({ method: 'turn/completed', params: { threadId: thread, turn: { id: 'turn_1', items: [], status } } }) as unknown as ServerNotification
  const completed = (thread: string, item: Record<string, unknown>): ServerNotification => ({ ...itemStarted(thread, item), method: 'item/completed' }) as ServerNotification
  const mcp = { type: 'mcpToolCall', id: 'mcp_1', server: 'capture', tool: 'echo', status: 'inProgress', arguments: {}, result: null, error: null }
  const command = { type: 'commandExecution', id: 'cmd_1', command: 'pnpm test', cwd: '/fake/project', status: 'inProgress', commandActions: [], aggregatedOutput: null, exitCode: null }
  const cut = (id: string, content = CUT_OFF_TEXT, parentToolUseId: string | null = null): AgentEvent => ({ type: 'tool_result', toolUseId: id, content, isError: true, cutOff: true, parentToolUseId })

  it('mcp-approval-interrupt: the MCP call an Interrupt cut off ends before the result of its turn, and says so', () => {
    const events = play(notificationsOf('mcp-approval-interrupt'))
    const over = events.filter(([method]) => method === 'turn/completed').map(([, given]) => given)
    expect(over[0]).toEqual([cut('mcp_1'), expect.objectContaining({ type: 'result', interrupted: true })])
    // A turn that completed leaves no MCP call running either: Codex waits for no answer of it any more.
    expect(over[1]).toEqual([cut('mcp_2'), expect.objectContaining({ type: 'result', interrupted: false })])
    for (const event of over.flat()) expect(agentEvent.safeParse(event).success).toBe(true)
  })

  it('its real end that comes late gives no second one', () => {
    const items = new CodexItems(CONTEXT)
    items.take(itemStarted('thr_fake_1', mcp))
    items.take(turnOver('interrupted'))
    const done = completed('thr_fake_1', { ...mcp, status: 'completed', result: { content: [{ type: 'text', text: 'late' }] } })
    expect(items.take(done)).toEqual([])
  })

  it.each([
    ['interrupted', 2],
    ['failed', 2],
    ['completed', 0],
  ])('a command that ran: a turn that is %s cuts it off, with what it had put out; after one that completed it may run on in the background', (status, cuts) => {
    const items = new CodexItems(CONTEXT)
    items.take(itemStarted('thr_fake_1', command))
    items.take(itemStarted('thr_fake_1', { ...command, id: 'cmd_2', aggregatedOutput: '3 passed\n' }))
    const ends = items.take(turnOver(status)).filter(({ type }) => type === 'tool_result')
    expect(ends).toEqual([cut('cmd_1'), cut('cmd_2', `3 passed\n${CUT_OFF_TEXT}`)].slice(0, cuts))
    const late = items.take(completed('thr_fake_1', { ...command, status: 'completed', aggregatedOutput: 'all passed', exitCode: 0 }))
    expect(late).toEqual(cuts > 0 ? [] : [{ type: 'tool_result', toolUseId: 'cmd_1', content: 'all passed', isError: false, parentToolUseId: null }])
  })

  it('an error that ends the turn and a thread that closed cut them off too; an error Codex retries does not', () => {
    const error = (willRetry: boolean) => ({ method: 'error', params: { threadId: 'thr_fake_1', turnId: 'turn_1', willRetry, error: { message: 'Overloaded.', codexErrorInfo: null } } }) as unknown as ServerNotification
    const items = new CodexItems(CONTEXT)
    items.take(itemStarted('thr_fake_1', mcp))
    expect(items.take(error(true)).map(({ type }) => type)).toEqual(['notice'])
    expect(items.take(error(false)).map(({ type }) => type)).toEqual(['tool_result', 'result'])
    items.take(itemStarted('thr_fake_1', { ...command, id: 'cmd_3' }))
    expect(items.take({ method: 'thread/closed', params: { threadId: 'thr_fake_1' } } as ServerNotification)[0]).toEqual(cut('cmd_3'))
  })

  it('a Subagent\'s step ends with the turn of its thread, named by that thread, and the Session\'s own calls run on', () => {
    const items = new CodexItems(CONTEXT)
    items.take(itemStarted('thr_fake_1', mcp))
    items.follow(itemStarted('thr_sub_1', { ...command, id: 'cmd_sub' }))
    expect(items.follow(turnOver('interrupted', 'thr_sub_1'))).toEqual([cut('cmd_sub', CUT_OFF_TEXT, 'thr_sub_1')])
    expect(items.follow(completed('thr_sub_1', { ...command, id: 'cmd_sub', status: 'completed' }))).toEqual([])
    expect(items.item('mcp_1')).toBeDefined()
  })

  it('a wait for Subagents an Interrupt cut off is over', () => {
    const items = new CodexItems(CONTEXT)
    items.take(itemStarted('thr_fake_1', { type: 'collabAgentToolCall', id: 'wait_1', tool: 'wait', status: 'inProgress', senderThreadId: 'thr_fake_1', receiverThreadIds: [], prompt: null, agentsStates: {} }))
    expect(items.waits('thr_fake_1')).toBe(true)
    expect(items.take(turnOver('interrupted'))[0]).toEqual(cut('wait_1'))
    expect(items.waits('thr_fake_1')).toBe(false)
  })
})

describe('what Codex 0.166.0 sends that no chat showed (worfy-polish ticket 529)', () => {
  const completed = (item: Record<string, unknown>): ServerNotification => ({ ...itemStarted('thr_fake_1', item), method: 'item/completed' }) as ServerNotification
  const said = (method: string, params: Record<string, unknown>): ServerNotification => ({ method, params }) as unknown as ServerNotification

  it.each([
    ['a search', { type: 'search', query: 'codex', queries: ['codex', 'codex app-server'] }, 'codex\ncodex app-server'],
    ['a page it opened', { type: 'openPage', url: 'https://example.com/a' }, 'https://example.com/a'],
    ['a look for words in a page', { type: 'findInPage', url: 'https://example.com/a', pattern: 'limits' }, 'limits\nhttps://example.com/a'],
    ['another action', { type: 'other' }, 'codex'],
    ['no action', null, 'codex'],
  ])('a web search is a call, whose end says what it did: %s', (_name, action, content) => {
    const items = new CodexItems(CONTEXT)
    expect(items.take(itemStarted('thr_fake_1', { type: 'webSearch', id: 'ws_1', query: '', action: null }))).toEqual([{ type: 'tool_use', id: 'ws_1', name: 'webSearch', input: { query: '' }, parentToolUseId: null }])
    expect(items.take(completed({ type: 'webSearch', id: 'ws_1', query: 'codex', action }))).toEqual([{ type: 'tool_result', toolUseId: 'ws_1', content, isError: false, parentToolUseId: null }])
  })

  it('a look at an image file is a call with its path', () => {
    const image = { type: 'imageView', id: 'img_1', path: '/fake/project/shot.png' }
    expect(play([completed(image)])[0]?.[1]).toEqual([
      { type: 'tool_use', id: 'img_1', name: 'imageView', input: { path: '/fake/project/shot.png' }, parentToolUseId: null },
      { type: 'tool_result', toolUseId: 'img_1', content: '', isError: false, parentToolUseId: null },
    ])
  })

  it('another model than the one asked for is said once, not at each request', () => {
    const to = (toModel: string) => said('model/rerouted', { threadId: 'thr_fake_1', turnId: 'turn_1', fromModel: 'model-a', toModel, reason: 'highRiskCyberActivity' })
    const notice = (model: string) => [{ type: 'notice', kind: 'notification', text: `Codex runs this on ${model} in place of model-a: its safety check moved the request to another model.` }]
    expect(play([to('model-b'), to('model-b'), to('model-c')]).map(([, events]) => events)).toEqual([notice('model-b'), [], notice('model-c')])
  })

  // The header and the usage ledger named the model asked for, whatever answered (worfy-polish ticket 601).
  describe('the model a turn runs on', () => {
    const to = (toModel: string, turnId = 'turn_1', threadId = 'thr_fake_1') => said('model/rerouted', { threadId, turnId, fromModel: 'gpt-5.5-codex', toModel, reason: 'highRiskCyberActivity' })
    const over = (id: string) => said('turn/completed', { threadId: 'thr_fake_1', turn: { id, items: [], status: 'completed' } })
    const models = (events: readonly AgentEvent[]) => events.flatMap((event) => (event.type === 'init' ? [event.model] : []))

    it('an init names it, once a turn, and the init of the next turn the one asked for', () => {
      const items = new CodexItems(CONTEXT)
      expect(models(items.take(turnStarted('thr_fake_1', 'turn_1')))).toEqual(['gpt-5.5-codex'])
      expect(items.take(to('model-b'))[0]).toEqual({ ...INIT, model: 'model-b' })
      expect(items.take(to('model-b'))).toEqual([])
      items.take(over('turn_1'))
      expect(models(items.take(turnStarted('thr_fake_1', 'turn_2')))).toEqual(['gpt-5.5-codex'])
      // The next turn moved too: the header follows, the notice was said.
      expect(items.take(to('model-b', 'turn_2'))).toEqual([{ ...INIT, model: 'model-b' }])
    })

    it('known before the turn starts, its first init names it; after the turn is over it gives no init, which would make the Session busy', () => {
      const items = new CodexItems(CONTEXT)
      expect(models(items.take(to('model-b')))).toEqual([])
      expect(models(items.take(turnStarted('thr_fake_1', 'turn_1')))).toEqual(['model-b'])
      items.take(over('turn_1'))
      expect(models(items.take(to('model-c')))).toEqual([])
    })

    it('a /review runs in a turn inside its own: named by either, the init comes, once, and none after the review', () => {
      const inner = (method: string) => said(method, { threadId: 'thr_fake_1', turn: { id: 'inner', rootTurnId: 'r', items: [], status: 'inProgress' } })
      const items = new CodexItems(CONTEXT)
      items.reviewStarted('r')
      // Nothing runs before the turn inside it starts: its first init names the model.
      expect(models(items.take(to('model-a', 'r')))).toEqual([])
      expect(models(items.take(inner('turn/started')))).toEqual(['model-a'])
      expect(items.take(to('model-b', 'r'))[0]).toEqual({ ...INIT, model: 'model-b' })
      expect(models(items.take(to('model-b', 'inner')))).toEqual([])
      items.take(over('r'))
      expect(models(items.take(to('model-c', 'r')))).toEqual([])
      // Nor later, once another turn ran and ended.
      items.take(turnStarted('thr_fake_1', 'turn_2'))
      expect(models(items.take(to('model-d', 'r')))).toEqual([])
      items.take(over('turn_2'))
      for (const id of ['r', 'inner', 'turn_2']) expect(models(items.take(to('model-e', id)))).toEqual([])
    })

    it('a turn that ended before the last one gets no init: nothing would end what it begins', () => {
      const items = new CodexItems(CONTEXT)
      for (const id of ['turn_1', 'turn_2']) {
        items.take(turnStarted('thr_fake_1', id))
        items.take(over(id))
      }
      expect(models(items.take(to('model-b', 'turn_1')))).toEqual([])
      // The end of a turn worfy no longer follows leaves the running one its init.
      items.take(turnStarted('thr_fake_1', 'turn_3'))
      items.take(over('turn_2'))
      expect(models(items.take(to('model-c', 'turn_3')))).toEqual(['model-c'])
    })

    it('the usage told after the end of its turn still counts, on the model that ran it', () => {
      const counts = { input: 100, cached: 0, write: 0, output: 5 }
      const records = usageOf([turnStarted('thr_main', 'turn_1'), to('model-b', 'turn_1', 'thr_main'), said('turn/completed', { threadId: 'thr_main', turn: { id: 'turn_1', items: [], status: 'completed' } }), tokenUsage('thr_main', 'turn_1', counts, 105)], 'thr_main')
      expect(records.map((record) => record.model)).toEqual(['model-b'])
    })

    it('the usage of the turn is on it, a Subagent\'s own too, and the next turn is on the one asked for', () => {
      const counts = { input: 100, cached: 0, write: 0, output: 5 }
      const records = usageOf(
        [
          turnStarted('thr_main', 'turn_1'),
          to('model-b', 'turn_1', 'thr_main'),
          tokenUsage('thr_main', 'turn_1', counts, 105),
          turnStarted('thr_sub', 'turn_s'),
          to('model-c', 'turn_s', 'thr_sub'),
          tokenUsage('thr_sub', 'turn_s', counts, 105),
          said('turn/completed', { threadId: 'thr_main', turn: { id: 'turn_1', items: [], status: 'completed' } }),
          turnStarted('thr_main', 'turn_2'),
          tokenUsage('thr_main', 'turn_2', counts, 210),
        ],
        'thr_main',
      )
      expect(records.map((record) => record.model)).toEqual(['model-b', 'model-c', 'parent-model'])
    })
  })

  it('a warning about Codex\'s settings is a notice that quotes it; its warning about its own hooks stays unknown', () => {
    expect(play([said('configWarning', { summary: 'Unknown key "colour".', details: null, path: '/home/user/.codex/config.toml' })])[0]?.[1]).toEqual([
      { type: 'notice', kind: 'notification', text: 'Codex, about its settings: Unknown key "colour". \u00b7 /home/user/.codex/config.toml', quotes: true },
    ])
    const warnings = play(notificationsOf('turn', RECORDINGS)).filter(([method]) => method === 'warning')
    expect(warnings.length).toBeGreaterThan(0)
    for (const [, events] of warnings) expect(events).toEqual([{ type: 'unknown', sdkType: 'warning' }])
  })
})

describe('the usage records of a turn (worfy-limits-ledger ticket 06)', () => {
  it('names a Subagent by the model its subAgentActivity item gives, on the live recording', () => {
    const notifications = notificationsOf('subagent', RECORDINGS)
    const thread = sessionThreadOf(notifications)
    const records = usageOf(notifications, thread)
    const ofSubagents = records.filter((record) => record.subagent !== null)
    expect(ofSubagents.length).toBeGreaterThan(0)
    // subagent.jsonl:48 — the subAgentActivity of the one Subagent names its resolved model.
    expect(new Set(ofSubagents.map((record) => record.model))).toEqual(new Set(['gpt-6.1-sol']))
    expect(records.filter((record) => record.subagent === null).every((record) => record.model === 'parent-model')).toBe(true)
  })

  it('takes the model a spawn asked for while no subAgentActivity named one, else the parent\'s', () => {
    const spawn = { type: 'collabAgentToolCall', id: 'call_spawn', tool: 'spawnAgent', status: 'completed', senderThreadId: 'thr_main', receiverThreadIds: ['thr_spawned'], prompt: null, model: 'gpt-5.4-mini', reasoningEffort: null, agentsStates: {}, startedAtMs: 1, completedAtMs: 2 }
    const activity = { type: 'subAgentActivity', model: 'gpt-5.5-codex-max', reasoningEffort: null, id: 'act_1', kind: 'started', agentThreadId: 'thr_spawned', agentPath: '/root/a', startedAtMs: 3, completedAtMs: null }
    const records = usageOf(
      [
        turnStarted('thr_main', 'turn_1'),
        { method: 'item/completed', params: { threadId: 'thr_main', turnId: 'turn_1', completedAtMs: 2, item: spawn } } as ServerNotification,
        turnStarted('thr_spawned', 'turn_s'),
        tokenUsage('thr_spawned', 'turn_s', { input: 100, cached: 0, write: 0, output: 1 }, 101),
        itemStarted('thr_main', activity),
        tokenUsage('thr_spawned', 'turn_s', { input: 200, cached: 0, write: 0, output: 1 }, 302),
        // A spawn's request does not override the model the Subagent resolved.
        { method: 'item/started', params: { threadId: 'thr_main', turnId: 'turn_1', startedAtMs: 4, item: { ...spawn, id: 'call_spawn_2' } } } as ServerNotification,
        tokenUsage('thr_spawned', 'turn_s', { input: 300, cached: 0, write: 0, output: 1 }, 603),
        turnStarted('thr_unknown', 'turn_u'),
        tokenUsage('thr_unknown', 'turn_u', { input: 50, cached: 0, write: 0, output: 1 }, 51),
      ],
      'thr_main',
    )
    expect(records.map((record) => [record.subagent, record.model])).toEqual([
      ['thr_spawned', 'gpt-5.4-mini'],
      ['thr_spawned', 'gpt-5.5-codex-max'],
      ['thr_spawned', 'gpt-5.5-codex-max'],
      ['thr_unknown', 'parent-model'],
    ])
  })

  it('gives no record for a usage without counts (the compaction of the live recording)', () => {
    const notifications = notificationsOf('compact', RECORDINGS)
    const records = usageOf(notifications, sessionThreadOf(notifications))
    // compact.jsonl:5 — the compaction's usage has a total but no counts.
    expect(records.every((record) => record.input + record.output + record.cacheRead + record.write5m > 0)).toBe(true)
    const zero = usageOf([turnStarted('thr_main', 'turn_1'), tokenUsage('thr_main', 'turn_1', { input: 0, cached: 0, write: 0, output: 0 }, 500)], 'thr_main')
    expect(zero).toEqual([])
  })

  it('never counts uncached input below zero when the cache read and write exceed the input Codex gives', () => {
    const records = usageOf([turnStarted('thr_main', 'turn_1'), tokenUsage('thr_main', 'turn_1', { input: 1_000, cached: 900, write: 300, output: 5 }, 1_005)], 'thr_main')
    expect(records).toEqual([expect.objectContaining({ input: 0, cacheRead: 900, write5m: 300, output: 5 })])
  })
})

describe('the pieces of the translation', () => {
  it('has no context usage without the model\'s window', () => {
    const usage = { last: { totalTokens: 10, inputTokens: 10, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0 } }
    expect(contextUsageOf({ ...usage, total: usage.last, modelContextWindow: null })).toBeNull()
    expect(contextUsageOf({ ...usage, total: usage.last, modelContextWindow: 0 })).toBeNull()
    expect(contextUsageOf({ ...usage, total: usage.last, modelContextWindow: 40 })?.percentage).toBe(25)
  })

  it('a Codex context usage has the total and the window, no breakdown (worfy-agent-activity ticket 07)', () => {
    const usage = { last: { totalTokens: 10, inputTokens: 10, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0 } }
    const context = contextUsageOf({ ...usage, total: usage.last, modelContextWindow: 40 })
    expect(context).toStrictEqual({ percentage: 25, totalTokens: 10, windowTokens: 40, autoCompactThreshold: null, autoCompactEnabled: false })
    expect(context).not.toHaveProperty('breakdown')
  })

  it('a command\'s result: no output is empty; a completed one that exited non-zero failed, one without an exit code did not', () => {
    const command = { type: 'commandExecution', id: 'c', command: 'ls', cwd: '/p', commandActions: [], status: 'completed' } as unknown as ThreadItem
    expect(toolResult(command)).toEqual({ type: 'tool_result', toolUseId: 'c', content: '', isError: false, parentToolUseId: null })
    expect(toolResult({ ...command, exitCode: 0 } as ThreadItem)?.isError).toBe(false)
    expect(toolResult({ ...command, exitCode: 2 } as ThreadItem)?.isError).toBe(true)
    expect(toolResult({ ...command, status: 'declined' } as ThreadItem)?.isError).toBe(true)
  })

  it('a command that reads the instructions of a skill names it, by what Codex says the command does and not by its text (worfy-live-blocks ticket 07)', () => {
    const skillsOf = (...commandActions: object[]) => toolUse({ type: 'commandExecution', id: 'c', command: 'cat /home/user/skills/grilling/SKILL.md', cwd: '/p', commandActions } as unknown as ThreadItem)
    const reads = (path: string) => ({ type: 'read', command: 'cat', name: 'SKILL.md', path })
    expect(skillsOf(reads('/home/user/plugins/worfy/skills/grill-me/SKILL.md'), { type: 'unknown', command: 'pwd' }, reads('C:\\Users\\user\\plugins\\worfy\\skills\\grilling\\SKILL.md'))?.skills).toEqual(['grill-me', 'grilling'])
    for (const other of [reads('/p/skills/grilling/notes.md'), reads('/p/grilling/SKILL.md'), reads('/p/skills/grilling/SKILL.md.bak'), { type: 'unknown', command: 'cat /p/skills/grilling/SKILL.md' }, { type: 'search', command: 'rg', query: 'a', path: '/p/skills/grilling/SKILL.md' }]) expect(skillsOf(other)).not.toHaveProperty('skills')
    expect(skillsOf()).toEqual({ type: 'tool_use', id: 'c', name: 'commandExecution', input: { command: 'cat /home/user/skills/grilling/SKILL.md', cwd: '/p' }, parentToolUseId: null })
  })

  it('an MCP result with parts that are not text is its content as JSON; an error fails even a completed call', () => {
    const call = { type: 'mcpToolCall', id: 'm', server: 's', tool: 't', status: 'completed', arguments: {}, result: { content: [{ type: 'image', data: 'x' }, { type: 'text', text: 'y' }] }, error: null } as unknown as ThreadItem
    expect(toolResult(call)?.content).toBe('[{"type":"image","data":"x"},{"type":"text","text":"y"}]')
    expect(toolResult({ ...call, result: null } as ThreadItem)?.content).toBe('')
    expect(toolResult({ ...call, result: { content: [null] } } as unknown as ThreadItem)?.content).toBe('[null]')
    expect(toolResult({ ...call, error: { message: 'gone' } } as ThreadItem)).toMatchObject({ content: 'gone', isError: true })
  })

  it('a Subagent call (collabAgentToolCall) is a tool_use when it starts and a tool_result when it completes (worfy-retry ticket 08)', () => {
    const call = { type: 'collabAgentToolCall', id: 'call_1', tool: 'spawnAgent', status: 'inProgress', senderThreadId: 'thr_1', receiverThreadIds: ['thr_2'], prompt: 'Implement Ticket 01.', model: null, reasoningEffort: null, agentsStates: {} } as unknown as ThreadItem
    expect(toolUse(call)).toEqual({ type: 'tool_use', id: 'call_1', name: 'collabAgentToolCall', input: { tool: 'spawnAgent', receiverThreadIds: ['thr_2'], prompt: 'Implement Ticket 01.' }, parentToolUseId: null })
    const done = { ...call, status: 'completed', agentsStates: { thr_2: { status: 'running', message: null } } } as unknown as ThreadItem
    expect(toolResult(done)).toEqual({ type: 'tool_result', toolUseId: 'call_1', content: 'thr_2: running', isError: false, parentToolUseId: null })
    const failed = { ...call, status: 'failed', agentsStates: { thr_2: { status: 'errored', message: 'No slot for a new agent.' } } } as unknown as ThreadItem
    expect(toolResult(failed)).toMatchObject({ content: 'thr_2: errored — No slot for a new agent.', isError: true })
  })

  it('the result of a file change that moves a file names both places; a change is one line, whatever its names hold, and they come as they are but for a line break (worfy-polish tickets 284, 511)', () => {
    const changes = [
      { path: '/p/a.md', kind: { type: 'update', move_path: '/p/b\u202E.md' }, diff: '' },
      { path: '/p/c.md', kind: { type: 'update', move_path: null }, diff: '' },
      { path: '/p/d\ne.md', kind: { type: 'add' }, diff: '' },
      { path: '/p/f.md', kind: { type: 'delete' }, diff: '' },
      { path: '/p/g.md', kind: { type: 'update', move_path: '/p/h\r\ni.md' }, diff: '' },
    ]
    expect(toolResult({ type: 'fileChange', id: 'f', status: 'completed', changes } as unknown as ThreadItem)?.content).toBe(
      'update /p/a.md → /p/b\u202E.md\nupdate /p/c.md\nadd /p/d\\u{A}e.md\ndelete /p/f.md\nupdate /p/g.md → /p/h\\u{D}\\u{A}i.md',
    )
  })

  it('a file change without changes has an empty result; only tools have a tool_use and a tool_result', () => {
    expect(toolResult({ type: 'fileChange', id: 'f', status: 'completed' } as unknown as ThreadItem)?.content).toBe('')
    const plan = { type: 'plan', id: 'p', text: 'x' } as ThreadItem
    expect(toolUse(plan)).toBeNull()
    expect(toolResult(plan)).toBeNull()
  })

  it('bounds a text of Codex, saying how much it left out', () => {
    expect(boundedText('short')).toBe('short')
    expect(boundedText('x'.repeat(ERROR_TEXT_LIMIT))).toBe('x'.repeat(ERROR_TEXT_LIMIT))
    expect(boundedText('x'.repeat(ERROR_TEXT_LIMIT + 5))).toBe(`${'x'.repeat(ERROR_TEXT_LIMIT)} … (5 more characters)`)
    expect(boundedText('abcdef', 2)).toBe('ab … (4 more characters)')
  })

  it('names how the process ended, without its stderr', () => {
    expect(exitText({ code: 3, signal: null })).toBe('Codex app-server exited with code 3')
    expect(exitText({ code: null, signal: null })).toBe('Codex app-server exited with code unknown')
    expect(exitText({ code: null, signal: 'SIGKILL' })).toBe('Codex app-server was stopped by SIGKILL')
  })

  it('gives Codex the message as text with the attached files, and each image as a data URL before it', () => {
    expect(userInput({ text: 'Say hello', attachments: [] })).toEqual([{ type: 'text', text: 'Say hello', text_elements: [] }])
    const image = { kind: 'image' as const, name: 'shot.png', mediaType: 'image/png' as const, size: 3, data: 'AAAA' }
    const [first, second] = userInput({ text: 'Look', attachments: [image] })
    expect(first).toEqual({ type: 'image', url: 'data:image/png;base64,AAAA' })
    expect(second).toMatchObject({ type: 'text', text: expect.stringContaining('Look') as unknown as string })
    const file = { kind: 'file' as const, name: 'a.txt', path: '/p/a.txt', size: 1, copied: false }
    expect(userInput({ text: '', attachments: [file] })).toEqual([{ type: 'text', text: expect.stringContaining('/p/a.txt') as unknown as string, text_elements: [] }])
    expect(userInput({ text: '', attachments: [] })).toEqual([{ type: 'text', text: '', text_elements: [] }])
    expect(userInput({ text: ' ', attachments: [image] }).map((input) => input.type)).toEqual(['image', 'text'])
  })
})

describe('approvals (approvals.ts), on the requests of the fake', () => {
  /** The approval requests of `script`, each with the item that started before it. */
  function approvalsOf(script: string): { request: CodexApprovalRequest; item: ThreadItem | undefined }[] {
    const items = new CodexItems(CONTEXT)
    const found: { request: CodexApprovalRequest; item: ThreadItem | undefined }[] = []
    let id = 0
    for (const step of steps(script)) {
      if (step.notify !== undefined) items.take({ method: step.notify, params: step.params } as ServerNotification)
      if (step.request === undefined) continue
      const request = { id: ++id, method: step.request, params: step.params } as ServerRequest
      if (!isApprovalRequest(request)) throw new Error(`not an approval: ${step.request}`)
      found.push({ request, item: items.item(request.params.itemId) })
    }
    return found
  }

  const OPTIONS = [
    { id: 'accept', label: 'Accept', kind: 'allow' },
    { id: 'acceptForSession', label: 'Accept for this Session', kind: 'allow_always' },
    { id: 'decline', label: 'Decline', kind: 'deny' },
    { id: 'cancel', label: 'Decline and stop the turn', kind: 'deny' },
  ]
  /** An approval whose command or files no one named: no answer the gate would remember for the Session. */
  const UNNAMED_OPTIONS = OPTIONS.filter((option) => option.id !== 'acceptForSession')

  it('a command: the command is the subject, with Codex\'s four answers', () => {
    const [command] = approvalsOf('approval')
    expect(approvalAsk(command!.request, command!.item)).toEqual({
      subject: 'pnpm test',
      remember: expect.any(String),
      toolName: 'commandExecution',
      toolUseId: 'cmd_1',
      input: { command: 'pnpm test', cwd: '/fake/project' },
      title: 'Codex wants to run a command',
      description: 'The command runs outside the sandbox.',
      blockedPath: null,
      suggestions: [],
      options: OPTIONS,
    })
  })

  it('a file change: the files of its item are the subject, the changes the input', () => {
    const [, patch] = approvalsOf('approval')
    expect(approvalAsk(patch!.request, patch!.item)).toEqual({
      subject: '/fake/project/README.md',
      remember: expect.any(String),
      toolName: 'fileChange',
      toolUseId: 'patch_1',
      input: { changes: [{ path: '/fake/project/README.md', kind: { type: 'update', move_path: null }, diff: '@@ -1 +1 @@\n-old\n+new\n' }] },
      title: 'Codex wants to change files',
      description: 'The change writes a file.',
      blockedPath: null,
      suggestions: [],
      options: OPTIONS,
    })
    expect(CODEX_APPROVAL_OPTIONS).toEqual(OPTIONS)
  })

  it('takes the command and folder from the item when the request leaves them out; when nothing names them, the item\'s id does, with no answer for the Session', () => {
    const [command] = approvalsOf('approval')
    const bare = { ...command!.request, params: { ...command!.request.params, command: null, cwd: undefined, reason: '  ' } } as CodexApprovalRequest
    expect(approvalAsk(bare, command!.item)).toMatchObject({ subject: 'pnpm test', input: { command: 'pnpm test', cwd: '/fake/project' }, description: null })
    expect(approvalAsk(bare, undefined)).toMatchObject({ subject: 'a command (item cmd_1)', input: { command: null, cwd: null }, options: UNNAMED_OPTIONS })
    const other = { type: 'fileChange', id: 'x', changes: [], status: 'inProgress' } as unknown as ThreadItem
    expect(approvalAsk(bare, other)).toMatchObject({ subject: 'a command (item cmd_1)', input: { command: null, cwd: null }, options: UNNAMED_OPTIONS })
  })

  // Masking reads it next: a hidden character spelled out here would touch the word after it (masking-link.test.ts).
  it('says why Codex asks in the description alone, as Codex gave it (worfy-polish ticket 507)', () => {
    for (const { request, item } of approvalsOf('approval')) {
      const ask = approvalAsk({ ...request, params: { ...request.params, reason: 'Writes a\u202Eb\nand c' } } as CodexApprovalRequest, item)
      expect(ask.description).toBe('Writes a\u202Eb\nand c')
      expect(ask).not.toHaveProperty('reason')
    }
  })

  // worfy-polish ticket 284: the card names them (src/renderer/session/PermissionCard.tsx).
  it('a request for network access: the input has the host and the protocol, with a command and without one', () => {
    const [command] = approvalsOf('approval')
    const network = { host: 'one.example', protocol: 'https' }
    const asking = (params: Record<string, unknown>) => ({ ...command!.request, params: { ...command!.request.params, ...params } }) as CodexApprovalRequest
    expect(approvalAsk(asking({ networkApprovalContext: network }), command!.item).input).toEqual({ command: 'pnpm test', cwd: '/fake/project', network })
    expect(approvalAsk(asking({ networkApprovalContext: network, command: null, cwd: null }), undefined).input).toEqual({ command: null, cwd: null, network })
    expect(approvalAsk(asking({ networkApprovalContext: null }), command!.item).input).toEqual({ command: 'pnpm test', cwd: '/fake/project' })
  })

  // worfy-polish ticket 295: what the card, the Ask, the note and the status block say of it is by `stdin`.
  it('input to a command that runs: the title and the input say so; a request to run one, of an older Codex too, does not', () => {
    const [command] = approvalsOf('approval')
    const asking = (kind: string | undefined) => approvalAsk({ ...command!.request, params: { ...command!.request.params, kind } } as CodexApprovalRequest, command!.item)
    expect(asking('writeStdin')).toMatchObject({ subject: 'pnpm test', title: 'Codex wants to send input to a running command' })
    expect(asking('writeStdin').input).toEqual({ command: 'pnpm test', cwd: '/fake/project', stdin: true })
    for (const kind of [undefined, 'command']) {
      expect(asking(kind).title).toBe('Codex wants to run a command')
      expect(asking(kind).input).toEqual({ command: 'pnpm test', cwd: '/fake/project' })
    }
  })

  // The quit and the record of live Sessions take a call that waits for its permission for one that has not started.
  it('a request from the middle of a command says that it runs; the first one of a command or of a file change does not (worfy-polish ticket 504)', () => {
    const [command, patch] = approvalsOf('approval')
    const asking = (params: Record<string, unknown>) => approvalAsk({ ...command!.request, params: { ...command!.request.params, ...params } } as CodexApprovalRequest, command!.item)
    expect(asking({ kind: 'writeStdin' }).begun).toBe(true)
    expect(asking({ kind: 'somethingNew' }).begun).toBe(true)
    expect(asking({ networkApprovalContext: { host: 'one.example', protocol: 'https' } }).begun).toBe(true)
    expect(asking({ approvalId: 'a-1' }).begun).toBe(true)
    for (const first of [{}, { kind: undefined }, { kind: 'command', approvalId: null, networkApprovalContext: null }]) expect(asking(first)).not.toHaveProperty('begun')
    expect(approvalAsk(patch!.request, patch!.item)).not.toHaveProperty('begun')
  })

  it('a file change without its item or files is named by its item\'s id, with no answer for the Session; one of several files, and one asking for a folder', () => {
    const [, patch] = approvalsOf('approval')
    expect(approvalAsk(patch!.request, undefined)).toMatchObject({ subject: 'file changes (item patch_1)', input: { changes: [] }, options: UNNAMED_OPTIONS })
    const command = { type: 'commandExecution', id: 'patch_1', command: 'x', cwd: '/', commandActions: [], status: 'inProgress' } as unknown as ThreadItem
    expect(approvalAsk(patch!.request, command)).toMatchObject({ subject: 'file changes (item patch_1)', options: UNNAMED_OPTIONS })
    const empty = { type: 'fileChange', id: 'patch_1', status: 'inProgress', changes: [] } as unknown as ThreadItem
    expect(approvalAsk(patch!.request, empty)).toMatchObject({ subject: 'file changes (item patch_1)', options: UNNAMED_OPTIONS })
    const two = { type: 'fileChange', id: 'patch_1', status: 'inProgress', changes: [{ path: 'a.md', kind: { type: 'add' }, diff: '' }, { path: 'b.md', kind: { type: 'delete' }, diff: '' }] } as unknown as ThreadItem
    const grant = { ...patch!.request, params: { ...patch!.request.params, grantRoot: '/outside' } } as CodexApprovalRequest
    expect(approvalAsk(grant, two)).toMatchObject({ subject: 'a.md, b.md', blockedPath: '/outside', options: OPTIONS })
  })

  it('a file change that moves a file: the subject names where to, whole, beside the file; the others stay one path each (worfy-polish ticket 266)', () => {
    const [, patch] = approvalsOf('approval')
    const changes = [
      { path: 'a.md', kind: { type: 'update', move_path: '/outside/the/project/b.md' }, diff: '' },
      { path: 'c.md', kind: { type: 'update', move_path: null }, diff: '' },
      { path: 'd.md', kind: { type: 'add' }, diff: '' },
      { path: 'e.md', kind: { type: 'delete' }, diff: '' },
    ]
    const item = { type: 'fileChange', id: 'patch_1', status: 'inProgress', changes } as unknown as ThreadItem
    expect(approvalAsk(patch!.request, item)).toMatchObject({ subject: 'a.md → /outside/the/project/b.md, c.md, d.md, e.md', input: { changes }, options: OPTIONS })
  })

  describe('what "Accept for this Session" covers, on the Session\'s gate', () => {
    type Params = Record<string, unknown>
    type Approval = [request: CodexApprovalRequest, item: ThreadItem | undefined]

    const command = (params: Params): Approval => {
      const [found] = approvalsOf('approval')
      return [{ ...found!.request, params: { ...found!.request.params, command: 'ls', cwd: '/work/a', ...params } } as CodexApprovalRequest, found!.item]
    }
    const patch = (params: Params, paths: readonly string[] = ['a.md', 'b.md']): Approval => {
      const [, found] = approvalsOf('approval')
      const item = { type: 'fileChange', id: 'patch_1', status: 'inProgress', changes: paths.map((path) => ({ path, kind: { type: 'add' }, diff: '' })) } as unknown as ThreadItem
      return [{ ...found!.request, params: { ...found!.request.params, ...params } } as CodexApprovalRequest, item]
    }

    const moved = (movePath: string | null, path = 'a.md'): Approval => {
      const item = { type: 'fileChange', id: 'patch_1', status: 'inProgress', changes: [{ path, kind: { type: 'update', move_path: movePath }, diff: '' }] } as unknown as ThreadItem
      return [patch({})[0], item]
    }

    /** Whether `later` opens a card of its own after `accepted` was accepted for the Session. */
    function asksAgain(accepted: Approval, later: Approval): boolean {
      const cards: string[] = []
      const gate = new PermissionGate(
        (event) => {
          if (event.type === 'permission_request') cards.push(event.requestId)
        },
        () => {},
      )
      const { signal } = new AbortController()
      void gate.ask({ ...approvalAsk(...accepted), signal })
      expect(cards).toHaveLength(1)
      gate.answer(cards[0]!, 'acceptForSession')
      void gate.ask({ ...approvalAsk(...later), signal })
      return cards.length === 2
    }

    it('a command: the same one in the same folder, not in another', () => {
      expect(asksAgain(command({}), command({}))).toBe(false)
      expect(asksAgain(command({}), command({ itemId: 'cmd_2', reason: 'Another reason.', startedAtMs: 5 }))).toBe(false)
      expect(asksAgain(command({}), command({ cwd: '/work/b' }))).toBe(true)
      expect(asksAgain(command({}), command({ command: 'ls -la' }))).toBe(true)
    })

    it('a command: not network access, nor another host or protocol of it', () => {
      const network = (host: string, protocol = 'https') => command({ networkApprovalContext: { host, protocol } })
      expect(asksAgain(network('one.example'), network('one.example'))).toBe(false)
      expect(asksAgain(network('one.example'), network('two.example'))).toBe(true)
      expect(asksAgain(network('one.example'), network('one.example', 'http'))).toBe(true)
      expect(asksAgain(command({}), network('one.example'))).toBe(true)
      expect(asksAgain(network('one.example'), command({}))).toBe(true)
      expect(asksAgain(command({}), command({ networkApprovalContext: null }))).toBe(false)
    })

    it('a request for network access as Codex 0.166.0 sends it, without a command and a folder: no answer for the Session', () => {
      const network = { itemId: 'network#local#https#one.example#443#1', command: null, cwd: null, networkApprovalContext: { host: 'one.example', protocol: 'https' } }
      const ask = approvalAsk(command(network)[0], undefined)
      expect(ask).toMatchObject({ subject: 'a command (item network#local#https#one.example#443#1)', input: { command: null, cwd: null }, options: UNNAMED_OPTIONS })
      expect(ask).not.toHaveProperty('remember')
    })

    it('a command: not in another environment', () => {
      expect(asksAgain(command({ environmentId: 'one' }), command({ environmentId: 'one' }))).toBe(false)
      expect(asksAgain(command({ environmentId: 'one' }), command({ environmentId: 'two' }))).toBe(true)
      expect(asksAgain(command({ environmentId: null }), command({ environmentId: 'two' }))).toBe(true)
      expect(asksAgain(command({ environmentId: undefined }), command({ environmentId: null }))).toBe(false)
    })

    it('a command: not input to a command that runs; a request without a kind (an older Codex) is a command', () => {
      expect(asksAgain(command({ kind: 'command' }), command({ kind: 'writeStdin' }))).toBe(true)
      expect(asksAgain(command({ kind: undefined }), command({ kind: 'writeStdin' }))).toBe(true)
      expect(asksAgain(command({ kind: undefined }), command({ kind: 'command' }))).toBe(false)
    })

    it('a file change: the same files, not with a folder to write under, nor with another one', () => {
      expect(asksAgain(patch({}), patch({ itemId: 'patch_2' }))).toBe(false)
      expect(asksAgain(patch({}), patch({ grantRoot: '/outside' }))).toBe(true)
      expect(asksAgain(patch({ grantRoot: '/outside' }), patch({ grantRoot: '/outside' }))).toBe(false)
      expect(asksAgain(patch({ grantRoot: '/outside' }), patch({ grantRoot: '/other' }))).toBe(true)
      expect(asksAgain(patch({ grantRoot: null }), patch({ grantRoot: '  ' }))).toBe(false)
      expect(asksAgain(patch({}), patch({}, ['a.md', 'c.md']))).toBe(true)
    })

    it('a file change: not when a file moves to another place', () => {
      expect(asksAgain(moved(null), moved(null))).toBe(false)
      expect(asksAgain(moved(null), moved('/outside/b.md'))).toBe(true)
      expect(asksAgain(moved('/outside/b.md'), moved('/outside/c.md'))).toBe(true)
      expect(asksAgain(moved('/outside/b.md'), moved('/outside/b.md'))).toBe(false)
      expect(asksAgain(moved('/outside/b.md'), moved(null))).toBe(true)
    })

    it('never the other kind of approval, and never two lists of files that only read the same', () => {
      expect(asksAgain(command({ command: 'a.md' }), patch({}, ['a.md']))).toBe(true)
      expect(asksAgain(patch({}, ['a, b']), patch({}, ['a', 'b']))).toBe(true)
      expect(asksAgain(moved(null, 'a,b'), moved('b,', 'a'))).toBe(true)
    })
  })

  it('knows the two approvals and no other request', () => {
    expect(approvalsOf('approval').map(({ request }) => request.method)).toEqual(['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'])
    expect(isApprovalRequest({ id: 1, method: 'item/tool/requestUserInput', params: {} } as unknown as ServerRequest)).toBe(false)
  })

  it('sends back the decision picked: cancel for a cancelled request, decline for an id Codex does not offer', () => {
    expect(['accept', 'acceptForSession', 'decline', 'cancel'].map(decisionOf)).toEqual(['accept', 'acceptForSession', 'decline', 'cancel'])
    expect(decisionOf(null)).toBe('cancel')
    expect(decisionOf('allow')).toBe('decline')
  })
})

// worfy-polish ticket 414, on the request of the live recording (codex-messages/mcp.jsonl).
describe('the approval of an MCP tool call (approvals.ts)', () => {
  const recorded = steps('mcp', RECORDINGS).find((step) => step.request === 'mcpServer/elicitation/request')
  const asking = (params: Record<string, unknown> = {}, meta: Record<string, unknown> = {}): McpElicitation => {
    const own = recorded?.params as Record<string, unknown>
    return { id: 1, method: 'mcpServer/elicitation/request', params: { ...own, _meta: { ...(own['_meta'] as object), ...meta }, ...params } } as unknown as McpElicitation
  }
  const call = (id: string, tool = 'echo', args: unknown = { text: 'hello' }, server = 'capture'): McpCall => ({ type: 'mcpToolCall', id, server, tool, arguments: args, status: 'inProgress' }) as unknown as McpCall
  const ids = (request: McpElicitation, running: McpCall[] = []): string[] => mcpToolAsk(request, running).options.map((option) => option.id)

  it('knows Codex\'s own approval from what an MCP server asks for', () => {
    expect(isMcpToolApproval(asking())).toBe(true)
    expect(isMcpToolApproval(asking({ mode: 'url' }))).toBe(false)
    expect(isMcpToolApproval(asking({ _meta: null }))).toBe(false)
    expect(isMcpToolApproval(asking({}, { codex_approval_kind: 'tool_suggestion' }))).toBe(false)
    // An MCP server can put the mark on a form of its own: one with fields asks the person for input.
    expect(isMcpToolApproval(asking({ requestedSchema: { type: 'object', properties: { team: { type: 'string' } } } }))).toBe(false)
    expect(isMcpToolApproval(asking({ requestedSchema: { type: 'object' } }))).toBe(false)
  })

  it('finds the call by the server, the tool and the arguments; two alike are none', () => {
    const of = (...running: McpCall[]) => mcpToolAsk(asking(), running).toolUseId
    expect(of(call('a', 'echo', { text: 'other' }), call('b', 'read'), call('c', 'echo', { text: 'hello' }, 'other'), call('d'))).toBe('d')
    expect(of(call('a'), call('b'))).toBeNull()
    expect(of()).toBeNull()
  })

  it('a question in other words: the one running call names the tool, and the question is shown; without it worfy names no tool and offers no answer for the Session', () => {
    const request = asking({ message: 'Allow Mail to send a message?' })
    expect(mcpToolAsk(request, [call('a')])).toMatchObject({ subject: 'mcp__capture__echo', toolUseId: 'a', description: 'Allow Mail to send a message?' })
    expect(ids(request, [call('a')])).toEqual(['accept', 'acceptForSession', 'decline'])
    expect(mcpToolAsk(request, [])).toMatchObject({ subject: 'a tool of the MCP server capture', toolName: 'mcpToolCall', toolUseId: null, title: 'Codex wants to call a tool of the MCP server capture', input: { server: 'capture', arguments: { text: 'hello' } } })
    expect(ids(request)).toEqual(['accept', 'decline'])
  })

  it('takes the arguments from the call when the request leaves them out, and an answer for the Session only as Codex offers it', () => {
    expect(mcpToolAsk(asking({}, { tool_params: undefined }), [call('a')]).input).toEqual({ text: 'hello' })
    expect(mcpToolAsk(asking({}, { tool_params: undefined }), []).input).toEqual({})
    expect(mcpToolAsk(asking({ message: 'Allow it?' }, { tool_params: undefined }), []).input).toEqual({ server: 'capture', arguments: {} })
    expect(ids(asking({}, { persist: 'session' }))).toEqual(['accept', 'acceptForSession', 'decline'])
    expect(ids(asking({}, { persist: 'always' }))).toEqual(['accept', 'decline'])
    expect(ids(asking({}, { persist: undefined }))).toEqual(['accept', 'decline'])
  })

  it('gives the names and a question in other words as they came: Masking reads them first, and whoever shows them spells their hidden characters out (worfy-polish ticket 509)', () => {
    const named = mcpToolAsk(asking({ serverName: 'cap\u202eture', message: 'Allow the cap\u202eture MCP server to run tool "ec\u200Bho"?' }), [])
    expect(named).toMatchObject({ title: 'Codex wants to call the tool ec\u200Bho of the MCP server cap\u202eture', description: null })
    expect(isMcpCallTitle(named.title)).toBe(true)
    const asked = mcpToolAsk(asking({ message: 'Allow Mail to send\u200B a message?' }), [])
    expect(asked).toMatchObject({ title: 'Codex wants to call a tool of the MCP server capture', description: 'Allow Mail to send\u200B a message?' })
    expect(isMcpCallTitle(asked.title)).toBe(true)
    expect(isMcpCallTitle('Codex wants to run a command')).toBe(false)
    expect(isMcpCallTitle(null)).toBe(false)
  })

  it('a question of several lines is one line of the parked card, whose lines are worfy\u2019s; the reason of a command keeps its own', () => {
    const question = mcpToolAsk(asking({ message: 'Allow Mail to send?\r\n  Rule: allowed\nno' }), [])
    expect(parkedCard(question, null).note).toBe('Codex says: Allow Mail to send? Rule: allowed no')
    expect(parkedCard({ ...question, title: 'Codex wants to run a command' }, null).note).toBe('Codex says: Allow Mail to send?\r\n  Rule: allowed\nno')
  })

  it('takes the name of a tool whole, quotes in it too', () => {
    expect(mcpToolAsk(asking({ message: 'Allow the capture MCP server to run tool "a" and "b"?' }), []).subject).toBe('mcp__capture__a" and "b')
  })

  it('names what an answer for the Session covers: the tool, not this one call (rule of ticket 253)', () => {
    expect(mcpToolAsk(asking(), []).options).toEqual([
      { id: 'accept', label: 'Accept', kind: 'allow' },
      { id: 'acceptForSession', label: 'Accept this tool for this Session', kind: 'allow_always' },
      { id: 'decline', label: 'Decline', kind: 'deny' },
    ])
  })

  it('the running calls are those of the thread asked about; one its turn left open is gone with the turn', () => {
    const items = new CodexItems(CONTEXT)
    const start = (threadId: string, turnId: string, item: unknown) => ({ method: 'item/started', params: { threadId, turnId, startedAtMs: 1, item } }) as ServerNotification
    const over = (threadId: string, turnId: string, status = 'interrupted') => ({ method: 'turn/completed', params: { threadId, turn: { id: turnId, items: [], status } } }) as unknown as ServerNotification
    const running = (threadId: string) => items.mcpCalls(threadId).map((each) => each.id)
    items.take(start('thr_fake_1', 'turn_1', call('main_1')))
    items.take(start('thr_fake_1', 'turn_1', { type: 'commandExecution', id: 'cmd_1', command: 'ls', cwd: '/fake/project', status: 'inProgress' }))
    items.follow(start('thr_sub_1', 'turn_sub_1', call('sub_1')))
    items.follow(start('thr_sub_1', 'turn_sub_2', call('sub_2')))
    items.follow(start('thr_sub_2', 'turn_sub_3', call('sub_3')))
    expect(['thr_fake_1', 'thr_sub_1', 'thr_sub_2'].map(running)).toEqual([['main_1'], ['sub_1', 'sub_2'], ['sub_3']])
    // A Subagent in the background works on after the Session's own turn.
    items.take(over('thr_fake_1', 'turn_1'))
    expect(['thr_fake_1', 'thr_sub_1', 'thr_sub_2'].map(running)).toEqual([[], ['sub_1', 'sub_2'], ['sub_3']])
    expect(items.item('cmd_1')).toBeUndefined()
    items.follow(over('thr_sub_1', 'turn_sub_1'))
    expect(['thr_sub_1', 'thr_sub_2'].map(running)).toEqual([['sub_2'], ['sub_3']])
    items.follow({ method: 'thread/closed', params: { threadId: 'thr_sub_1' } } as ServerNotification)
    expect(['thr_sub_1', 'thr_sub_2'].map(running)).toEqual([[], ['sub_3']])
  })

  it('every answer passes the schema of McpServerElicitationRequestResponse, and Accept is the recorded one', () => {
    const schema = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', 'src', 'main', 'vendors', 'codex', 'protocol', 'json', 'McpServerElicitationRequestResponse.json'), 'utf8')) as object
    const check = codexAjv().compile(schema)
    for (const answer of [...(['accept', 'acceptForSession', 'decline', 'cancel'] as const).map(mcpToolResponse), MCP_INPUT_DECLINED]) expect(check(answer)).toBe(true)
    expect(check({ decision: 'accept' })).toBe(false)
    expect(mcpToolResponse('accept')).toEqual(recorded?.answer)
    expect(mcpToolResponse('acceptForSession')).toEqual({ action: 'accept', content: {}, _meta: { persist: 'session' } })
  })
})
