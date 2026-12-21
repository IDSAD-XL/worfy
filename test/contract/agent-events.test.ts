// The boundary between the Agent SDK and worfy: every SDK message captured by ticket 06
// (test/fixtures/sdk-messages/) turns into worfy's own events, and nothing the SDK sends can
// throw out of the mapper.
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { agentEvent, type AgentEvent } from '../../src/shared/agent/events'
import { sdkMessageToEvents } from '../../src/shared/vendors/claude/events'

const fixturesDir = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'fixtures', 'sdk-messages')

type Message = Record<string, unknown>

/** SDK messages of one fixture file; the spike's own `probe_error` records are not SDK messages. */
function fixture(name: string): Message[] {
  return readFileSync(join(fixturesDir, name), 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as Message)
    .filter((message) => !('probe_error' in message))
}

function first(name: string, match: (message: Message) => boolean): Message {
  const found = fixture(name).find(match)
  if (!found) throw new Error(`no matching message in ${name}`)
  return found
}

const isSystem = (subtype: string) => (m: Message) => m.type === 'system' && m.subtype === subtype
const contentTypes = (m: Message): string[] => {
  const content = (m.message as { content?: unknown } | undefined)?.content
  return Array.isArray(content) ? content.map((block: { type?: string }) => String(block.type)) : [typeof content]
}

const allFixtures = readdirSync(fixturesDir).filter((name) => name.endsWith('.jsonl'))

describe('SDK messages → agent events', () => {
  it('turns system/init into an init event with the session facts', () => {
    const message = first('stop-hook.jsonl', isSystem('init'))
    expect(sdkMessageToEvents(message)).toEqual([
      {
        type: 'init',
        sdkSessionId: '00000000-0000-4000-8000-000000000151',
        model: 'claude-haiku-5-5',
        permissionMode: 'bypassPermissions',
        apiKeySource: 'none',
        cwd: '<repo>',
        claudeCodeVersion: '2.1.354',
        slashCommands: message.slash_commands,
        // The plugins it lists, with their errors (worfy-harness-guarantees ticket 07): none here.
        plugins: (message.plugins as { name: string; path: string }[]).map(({ name, path }) => ({ name, path })),
        pluginErrors: [],
      },
    ])
  })

  it('keeps every slash command of system/init, including ship-ticket when the user has it', () => {
    const message = { ...first('init.jsonl', isSystem('init')), slash_commands: ['ship-ticket', 'epic-wave', 'compact'] }
    const [event] = sdkMessageToEvents(message)
    expect(event?.type === 'init' && event.slashCommands).toEqual(['ship-ticket', 'epic-wave', 'compact'])
  })

  it('turns an assistant text block into a text event and a thinking block into a thinking event', () => {
    const text = first('controls.jsonl', (m) => m.type === 'assistant' && contentTypes(m).includes('text'))
    expect(sdkMessageToEvents(text)).toEqual([{ type: 'text', text: 'NO', messageId: expect.any(String) as string, parentToolUseId: null, synthetic: false }])
    const thinking = first('controls.jsonl', (m) => m.type === 'assistant' && contentTypes(m).includes('thinking'))
    expect(sdkMessageToEvents(thinking)).toEqual([{ type: 'thinking', text: '', messageId: expect.any(String) as string, parentToolUseId: null }])
  })

  it('marks the answer Claude Code writes itself (model <synthetic>) as synthetic text', () => {
    const message = first('no-login.jsonl', (m) => m.type === 'assistant')
    expect(sdkMessageToEvents(message)).toEqual([
      { type: 'text', text: 'Not logged in · Please run /login', messageId: expect.any(String) as string, parentToolUseId: null, synthetic: true },
    ])
  })

  it('turns tool_use and tool_result into their events', () => {
    const use = first('permissions.jsonl', (m) => m.type === 'assistant' && contentTypes(m).includes('tool_use'))
    const [useEvent] = sdkMessageToEvents(use)
    expect(useEvent).toMatchObject({ type: 'tool_use', name: 'Bash', parentToolUseId: null })
    expect(useEvent?.type === 'tool_use' && useEvent.input).toMatchObject({ command: expect.stringContaining('mkdir -p') as string })

    const result = first('permissions.jsonl', (m) => m.type === 'user' && contentTypes(m).includes('tool_result'))
    const [resultEvent] = sdkMessageToEvents(result)
    expect(resultEvent).toMatchObject({ type: 'tool_result', isError: false, parentToolUseId: null })
    expect(resultEvent?.type === 'tool_result' && resultEvent.toolUseId).toBe(useEvent?.type === 'tool_use' && useEvent.id)
  })

  it('turns a Stop hook that blocked the turn into a hook event and drops silent hooks', () => {
    const responses = fixture('stop-hook.jsonl').filter(isSystem('hook_response'))
    // The user's SessionStart and UserPromptSubmit hooks that print additionalContext are events too.
    const events = responses.flatMap((m) => sdkMessageToEvents(m)).filter((e) => e.type === 'hook' && e.hookEvent === 'Stop')
    // Two blocks (exit 2) and one additionalContext answer: the three continuations of ticket 06.
    expect(events.map((e) => e.type === 'hook' && e.exitCode)).toEqual([2, 2, 0])
    expect(events[0]).toMatchObject({ type: 'hook', hookEvent: 'Stop', outcome: 'error', stderr: expect.stringContaining('The quality gate is red') as string })
    expect(events[2]).toMatchObject({ type: 'hook', stdout: expect.stringContaining('additionalContext') as string })
    // The quiet SessionStart and Stop hooks that printed nothing: only the end of their run, a sign of life
    // that no window shows (worfy-stuck-agents ticket 03).
    const silent = responses.filter((m) => m.exit_code === 0 && m.stdout === '' && m.stderr === '')
    expect(silent.length).toBeGreaterThan(0)
    for (const message of silent) expect(sdkMessageToEvents(message)).toEqual([{ type: 'alive', hook: { id: message.hook_id, phase: 'ended' } }])
  })

  it('shows the Stop hook feedback Claude Code feeds back to the model as a synthetic notice', () => {
    const message = first('stop-hook.jsonl', (m) => m.type === 'user' && m.isSynthetic === true)
    expect(sdkMessageToEvents(message)).toEqual([{ type: 'notice', kind: 'synthetic', text: expect.stringContaining('Stop hook feedback') as string }])
  })

  it('shows the interruption marker and local command output as notices', () => {
    const interrupted = first('controls.jsonl', (m) => m.type === 'user' && contentTypes(m).includes('text'))
    expect(sdkMessageToEvents(interrupted)).toEqual([{ type: 'notice', kind: 'user', text: '[Request interrupted by user]' }])
    const local = first('controls.jsonl', (m) => m.type === 'user' && contentTypes(m).includes('string'))
    expect(sdkMessageToEvents(local)).toEqual([{ type: 'notice', kind: 'local_command', text: expect.stringContaining('Set model to') as string }])
  })

  it('turns rate_limit_event into a limits event with the windows it carries', () => {
    const at = Date.UTC(2026, 10, 10, 15, 0)
    const window = { vendor: 'claude', receivedAt: at, source: 'sdk' }
    // The account of the 2026-12-21 capture has a seven-day window only, at 6%, below any warning threshold.
    expect(sdkMessageToEvents(first('controls.jsonl', (m) => m.type === 'rate_limit_event'), at)).toEqual([
      {
        type: 'limits',
        vendor: 'claude',
        windows: [{ ...window, id: 'seven_day', label: '7-day', usedPercent: 6, windowMinutes: 10080, resetsAt: 1798430400, state: 'ok' }],
        status: { text: 'allowed', state: 'ok', windowId: 'seven_day', resetsAt: 1798430400 },
      },
    ])
  })

  it('turns a rate_limit_event past the warning threshold into a warning limits event', () => {
    // As the 2026-11-28 capture (Claude Code 2.1.332) had it: the account past its 75% threshold, with the top-level
    // utilization, surpassedThreshold and overageEnabled that the 2026-12-21 capture at 6% did not carry.
    const message = {
      type: 'rate_limit_event',
      rate_limit_info: {
        status: 'allowed_warning',
        resetsAt: 1796011200,
        rateLimitType: 'seven_day',
        utilization: 0.77,
        overageStatus: 'rejected',
        overageDisabledReason: 'org_level_disabled',
        isUsingOverage: false,
        surpassedThreshold: 0.75,
        unifiedWindows: { seven_day: { utilization: 0.77, resetsAt: 1796011200, status: 'allowed_warning', surpassedThreshold: 0.75 } },
        overageEnabled: false,
      },
      uuid: '00000000-0000-4000-8000-000000000106',
      session_id: '00000000-0000-4000-8000-000000000081',
    }
    const at = Date.UTC(2026, 10, 28, 15, 0)
    const window = { vendor: 'claude', receivedAt: at, source: 'sdk' }
    expect(sdkMessageToEvents(message, at)).toEqual([
      {
        type: 'limits',
        vendor: 'claude',
        windows: [{ ...window, id: 'seven_day', label: '7-day', usedPercent: 77, windowMinutes: 10080, resetsAt: 1796011200, state: 'warning' }],
        status: { text: 'allowed_warning', state: 'warning', windowId: 'seven_day', resetsAt: 1796011200 },
      },
    ])
  })

  it('turns a rate_limit_event with both windows into a limits event with both', () => {
    // As the 2026-10-05 capture (Claude Code 2.1.289) had it; the later ones have no five-hour window.
    const message = {
      type: 'rate_limit_event',
      rate_limit_info: {
        status: 'allowed',
        resetsAt: 1791184200,
        rateLimitType: 'five_hour',
        overageStatus: 'rejected',
        overageDisabledReason: 'org_level_disabled',
        isUsingOverage: false,
        unifiedWindows: { five_hour: { utilization: 0.07, resetsAt: 1791184200 }, seven_day: { utilization: 0.62, resetsAt: 1791172800 } },
      },
      uuid: '00000000-0000-4000-8000-000000000012',
      session_id: '00000000-0000-4000-8000-000000000003',
    }
    const at = Date.UTC(2026, 9, 5, 5, 0)
    const window = { vendor: 'claude', receivedAt: at, source: 'sdk' }
    expect(sdkMessageToEvents(message, at)).toEqual([
      {
        type: 'limits',
        vendor: 'claude',
        windows: [
          { ...window, id: 'five_hour', label: '5-hour', usedPercent: 7, windowMinutes: 300, resetsAt: 1791184200, state: 'ok' },
          { ...window, id: 'seven_day', label: '7-day', usedPercent: 62, windowMinutes: 10080, resetsAt: 1791172800, state: null },
        ],
        status: { text: 'allowed', state: 'ok', windowId: 'five_hour', resetsAt: 1791184200 },
      },
    ])
  })

  it('turns a successful result into a result event with cost, tokens and duration', () => {
    const message = first('controls.jsonl', (m) => m.type === 'result')
    expect(sdkMessageToEvents(message)).toEqual([
      {
        type: 'result',
        subtype: 'success',
        isError: false,
        error: null,
        text: 'NO',
        costUsd: 0.0029405000000000004,
        durationMs: 1599,
        numTurns: 1,
        usage: {
          inputTokens: expect.any(Number) as number,
          outputTokens: expect.any(Number) as number,
          cacheCreationInputTokens: expect.any(Number) as number,
          cacheReadInputTokens: expect.any(Number) as number,
        },
        terminalReason: 'completed',
        interrupted: false,
      },
    ])
  })

  it('carries the error of a failed result: interrupted turn, Not logged in, Prompt is too long', () => {
    const interrupted = first('controls.jsonl', (m) => m.type === 'result' && m.subtype === 'error_during_execution')
    expect(sdkMessageToEvents(interrupted)[0]).toMatchObject({ type: 'result', isError: true, error: expect.stringContaining('ede_diagnostic') as string, interrupted: true })
    const noLogin = first('no-login.jsonl', (m) => m.type === 'result')
    expect(sdkMessageToEvents(noLogin)[0]).toMatchObject({ type: 'result', subtype: 'success', isError: true, error: 'Not logged in · Please run /login', interrupted: false })
    // A context that outgrew the window, as the 2026-10-05 capture (Claude Code 2.1.289, haiku 4.5)
    // had it; haiku 5.5 of the 2026-11-10 capture has room for the same context.
    const tooLong = {
      type: 'result',
      subtype: 'success',
      is_error: true,
      result: 'Prompt is too long',
      terminal_reason: 'prompt_too_long',
      api_error_status: 400,
      stop_reason: 'stop_sequence',
      duration_ms: 984,
      duration_api_ms: 4844,
      num_turns: 1,
      total_cost_usd: 0.345856,
      usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
      modelUsage: {},
      permission_denials: [],
      uuid: '00000000-0000-4000-8000-000000000048',
      session_id: '00000000-0000-4000-8000-000000000003',
    }
    expect(sdkMessageToEvents(tooLong)[0]).toMatchObject({ type: 'result', isError: true, error: 'Prompt is too long', terminalReason: 'prompt_too_long' })
  })

  it('turns live text deltas into delta events and ignores the other stream events', () => {
    const delta = { type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '1 2 ' } }, parent_tool_use_id: null, session_id: 's', uuid: 'u' }
    expect(sdkMessageToEvents(delta)).toEqual([{ type: 'delta', kind: 'text', text: '1 2 ', parentToolUseId: null }])
    const others = fixture('controls.jsonl').filter((m) => m.type === 'stream_event' && (m.event as { type: string }).type !== 'content_block_delta')
    expect(others.length).toBeGreaterThan(0)
    for (const message of others) expect(sdkMessageToEvents(message)).toEqual([])
  })

  it('turns system/status, notification and commands_changed into their events', () => {
    // The 2026-10-05 capture compacted (Claude Code 2.1.289); the later ones did not need to.
    const status = { type: 'system', subtype: 'status', status: 'compacting', session_id: '00000000-0000-4000-8000-000000000003', uuid: '00000000-0000-4000-8000-000000000044' }
    expect(sdkMessageToEvents(status)).toEqual([{ type: 'status', status: 'compacting', permissionMode: null }])
    const notification = first('stop-hook.jsonl', isSystem('notification'))
    expect(sdkMessageToEvents(notification)).toEqual([{ type: 'notice', kind: 'notification', text: 'stop hook problem · ctrl+o to see' }])
    const commands = first('init.jsonl', isSystem('commands_changed'))
    const [event] = sdkMessageToEvents(commands)
    expect(event?.type).toBe('commands')
    expect(event?.type === 'commands' && event.slashCommands).toContain('cloudflare')
  })

  it('turns a subagent start and its task-notification into subagent events', () => {
    // Shapes from sdk.d.ts (SDKTaskStartedMessage, SDKTaskNotificationMessage): ticket 06 did not
    // start a subagent, so no fixture has them.
    const started = { type: 'system', subtype: 'task_started', task_id: 't1', tool_use_id: 'toolu_1', description: 'Map the IPC layer', subagent_type: 'scout', uuid: 'u', session_id: 's' }
    expect(sdkMessageToEvents(started)).toEqual([
      {
        type: 'subagent',
        phase: 'started',
        taskId: 't1',
        toolUseId: 'toolu_1',
        description: 'Map the IPC layer',
        subagentType: 'scout',
        status: null,
        summary: null,
        isBackgrounded: null,
        taskType: null,
        ambient: null,
        reason: null,
      },
    ])
    const finished = { type: 'system', subtype: 'task_notification', task_id: 't1', status: 'completed', output_file: '/tmp/x', summary: 'done', uuid: 'u', session_id: 's' }
    expect(sdkMessageToEvents(finished)).toEqual([
      {
        type: 'subagent',
        phase: 'finished',
        taskId: 't1',
        toolUseId: null,
        description: null,
        subagentType: null,
        status: 'completed',
        summary: 'done',
        isBackgrounded: null,
        taskType: null,
        ambient: null,
        reason: null,
      },
    ])
  })

  // worfy-daily ticket 29: test/fixtures/sdk-messages/background-tasks.jsonl, one Bash in the background.
  it('turns a background task start into a subagent event that says it runs in the background', () => {
    const [event] = sdkMessageToEvents(first('background-tasks.jsonl', isSystem('task_started')))
    expect(event).toMatchObject({ type: 'subagent', phase: 'started', taskId: 'b5qpcjsoa', isBackgrounded: true, taskType: 'local_bash', ambient: null })
    const restarted = { type: 'system', subtype: 'task_notification', task_id: 't9', status: 'stopped', reason: 'worker_restart', ambient: true, output_file: '/tmp/x', summary: 's', uuid: 'u', session_id: 's' }
    expect(sdkMessageToEvents(restarted)).toEqual([expect.objectContaining({ phase: 'finished', status: 'stopped', reason: 'worker_restart', ambient: true })])
  })

  it('turns background_tasks_changed into the whole list of live tasks, ambient flag included', () => {
    const levels = fixture('background-tasks.jsonl')
      .filter(isSystem('background_tasks_changed'))
      .map((message) => sdkMessageToEvents(message))
    expect(levels).toEqual([
      [{ type: 'background_tasks_changed', tasks: [{ taskId: 'b5qpcjsoa', taskType: 'local_bash', description: 'sleep 5', ambient: false }] }],
      [{ type: 'background_tasks_changed', tasks: [] }],
    ])
    const ambient = { type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'w1', task_type: 'monitor', description: 'watch', ambient: true, secret: 'leak-me' }], uuid: 'u', session_id: 's' }
    expect(sdkMessageToEvents(ambient)).toEqual([{ type: 'background_tasks_changed', tasks: [{ taskId: 'w1', taskType: 'monitor', description: 'watch', ambient: true }] }])
  })

  it('turns task_updated and task_progress into task_activity; a move to the background is marked', () => {
    expect(sdkMessageToEvents(first('background-tasks.jsonl', isSystem('task_updated')))).toEqual([{ type: 'task_activity', taskId: 'b5qpcjsoa', backgrounded: false }])
    const moved = { type: 'system', subtype: 'task_updated', task_id: 't2', patch: { is_backgrounded: true }, uuid: 'u', session_id: 's' }
    expect(sdkMessageToEvents(moved)).toEqual([{ type: 'task_activity', taskId: 't2', backgrounded: true }])
    const progress = { type: 'system', subtype: 'task_progress', task_id: 't3', description: 'd', usage: { total_tokens: 1, tool_uses: 1, duration_ms: 1 }, uuid: 'u', session_id: 's' }
    expect(sdkMessageToEvents(progress)).toEqual([{ type: 'task_activity', taskId: 't3', backgrounded: false }])
  })

  it('turns a background_tasks_changed of the wrong shape into an unknown event', () => {
    expect(sdkMessageToEvents({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 7 }], session_id: 's' })).toEqual([{ type: 'unknown', sdkType: 'system/background_tasks_changed' }])
    expect(sdkMessageToEvents({ type: 'system', subtype: 'background_tasks_changed', tasks: 'none', session_id: 's' })).toEqual([{ type: 'unknown', sdkType: 'system/background_tasks_changed' }])
  })

  it.each(allFixtures)('maps every message of %s without unknown events or exceptions', (name) => {
    for (const message of fixture(name)) {
      const events = sdkMessageToEvents(message)
      expect(
        events.filter((e) => e.type === 'unknown'),
        JSON.stringify(message).slice(0, 200),
      ).toEqual([])
      // Each event is already in the shape the IPC contract describes.
      for (const event of events) expect(agentEvent.parse(event)).toEqual(event)
    }
  })

  it.each([
    ['an unknown type', { type: 'brand_new_message', session_id: 's' }, 'brand_new_message'],
    ['an unknown system subtype', { type: 'system', subtype: 'teleported', session_id: 's' }, 'system/teleported'],
    ['a known type in a shape that changed', { type: 'system', subtype: 'init', session_id: 42 }, 'system/init'],
    ['a value that is not an object', 'garbage', 'string'],
    ['null', null, 'null'],
  ])('turns %s into an unknown event instead of throwing', (_label, message, sdkType) => {
    expect(sdkMessageToEvents(message)).toEqual([{ type: 'unknown', sdkType }])
  })

  it('copies only the declared fields: extra SDK keys never reach the renderer', () => {
    const message = { ...first('stop-hook.jsonl', isSystem('init')), secret_token: 'leak-me' }
    expect(JSON.stringify(sdkMessageToEvents(message))).not.toContain('leak-me')
  })
})

describe('agent event schema', () => {
  const event: AgentEvent = { type: 'state', state: 'idle', error: null }

  it('rejects an event of the wrong shape', () => {
    expect(agentEvent.safeParse({ type: 'state', state: 'sleeping', error: null }).success).toBe(false)
    expect(agentEvent.safeParse({ type: 'background_tasks', tasks: [{ taskId: 1, taskType: null, description: null }] }).success).toBe(false)
    expect(agentEvent.safeParse({ type: 'background_tasks_changed', tasks: [{ taskId: 'a', taskType: null, description: null, ambient: 'yes' }] }).success).toBe(false)
    expect(agentEvent.safeParse({ type: 'result', subtype: 'success', isError: 'no' }).success).toBe(false)
  })

  it('keeps the answer of a question whose text is "__proto__" as an own key', () => {
    // How it arrives: JSON (a transcript, a Linked machine) or a structured clone, both with an own key.
    const raw = JSON.parse('{"type":"question_resolved","requestId":"q-1","outcome":"answered","answers":{"__proto__":"Postgres","Which cache?":"Redis"}}') as unknown
    const parsed = agentEvent.parse(raw)
    if (parsed.type !== 'question_resolved') throw new Error(parsed.type)
    expect(Object.hasOwn(parsed.answers, '__proto__')).toBe(true)
    expect(Object.getPrototypeOf(parsed.answers)).toBe(Object.prototype)
    expect(Object.entries(parsed.answers)).toEqual([
      ['__proto__', 'Postgres'],
      ['Which cache?', 'Redis'],
    ])
    expect(agentEvent.safeParse({ ...(raw as object), answers: { a: 1 } }).success).toBe(false)
    expect(agentEvent.safeParse({ ...(raw as object), answers: ['a'] }).success).toBe(false)
    expect(agentEvent.safeParse({ ...(raw as object), answers: null }).success).toBe(false)
  })

  it('strips keys the schema does not declare', () => {
    expect(agentEvent.parse({ ...event, extra: 'x' })).toStrictEqual(event)
    const tasks: Extract<AgentEvent, { type: 'background_tasks' }> = { type: 'background_tasks', tasks: [{ taskId: 'a', taskType: 'local_agent', description: 'd' }] }
    expect(agentEvent.parse({ ...tasks, tasks: [{ ...tasks.tasks[0], prompt: 'secret' }] })).toStrictEqual(tasks)
  })
})
