// The translation of Agent SDK messages into worfy's events lives in the Claude driver's own module
// (src/shared/vendors/claude/events.ts, worfy-multi-vendor ticket 14). Every recorded SDK message
// (test/fixtures/sdk-messages/) gives the events it gave before the move:
// test/fixtures/sdk-events/claude.json was written by sdkMessageToEvents of src/shared/agent/events.ts
// before ticket 14, each message received at AT. It pins the translation: a change of the translation
// on purpose, or new recorded messages, write the record anew in the same pull request.
import type { SDKControlGetContextUsageResponse } from '@anthropic-ai/claude-agent-sdk'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import * as model from '../../src/shared/agent/events'
import { contextUsageOf, sdkMessageToEvents } from '../../src/shared/vendors/claude/events'

type Category = SDKControlGetContextUsageResponse['categories'][number]

const MESSAGES = join(import.meta.dirname, '..', 'fixtures', 'sdk-messages')
const BEFORE = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'sdk-events', 'claude.json'), 'utf8')) as Record<string, unknown[]>
const AT = 1_790_000_000_000

const recorded = readdirSync(MESSAGES)
  .filter((name) => name.endsWith('.jsonl'))
  .sort()

describe('the Claude translation of SDK messages', () => {
  it('has a record of the events before the move for every recorded file, and only those', () => {
    expect(Object.keys(BEFORE).sort()).toEqual(recorded)
  })

  it.each(recorded)('%s gives the same events as before the move', (file) => {
    const messages = readFileSync(join(MESSAGES, file), 'utf8')
      .split('\n')
      .filter((line) => line.trim() !== '')
      .map((line) => JSON.parse(line) as unknown)
    expect(messages.map((message) => sdkMessageToEvents(message, AT))).toEqual(BEFORE[file])
  })

  it('every event it gives is one of the model', () => {
    for (const events of Object.values(BEFORE)) for (const each of events.flat()) expect(model.agentEvent.safeParse(each).success).toBe(true)
  })

  describe('work worfy does not show is a sign of life, not a line of the transcript (worfy-stuck-agents ticket 03)', () => {
    const system = (subtype: string, fields: Record<string, unknown> = {}) => ({ type: 'system', subtype, uuid: 'u-1', session_id: 's-1', ...fields })
    const hook = { hook_id: 'hook-1', hook_name: 'PreToolUse:Bash', hook_event: 'PreToolUse' }

    it.each([
      ['hook_started', system('hook_started', hook), { id: 'hook-1', phase: 'running' }],
      ['hook_progress', system('hook_progress', { ...hook, stdout: '', stderr: '', output: '' }), { id: 'hook-1', phase: 'running' }],
      ['thinking_tokens', system('thinking_tokens', { estimated_tokens: 120, estimated_tokens_delta: 20 }), null],
    ])('%s gives an alive event, which stays in main', (_name, message, signed) => {
      const events = sdkMessageToEvents(message, AT)
      expect(events).toEqual([{ type: 'alive', hook: signed }])
      for (const event of events) {
        expect(model.agentEvent.safeParse(event).success).toBe(true)
        expect(model.isMainOnlyEvent(event)).toBe(true)
      }
    })

    it.each(['hook_started', 'hook_progress'])('a %s that names no hook run gives nothing, not an unknown event', (subtype) => {
      const unnamed = { hook_name: hook.hook_name, hook_event: hook.hook_event }
      expect(sdkMessageToEvents(system(subtype, unnamed), AT)).toEqual([])
    })

    it('a hook_response ends the hook run: a silent one gives only that, one that said something its hook event too', () => {
      const response = (fields: Record<string, unknown>) => system('hook_response', { ...hook, output: '', stdout: '', stderr: '', exit_code: 0, outcome: 'success', ...fields })
      expect(sdkMessageToEvents(response({}), AT)).toEqual([{ type: 'alive', hook: { id: 'hook-1', phase: 'ended' } }])
      expect(sdkMessageToEvents(response({ exit_code: 2, stderr: 'no', outcome: 'error' }), AT)).toEqual([
        { type: 'alive', hook: { id: 'hook-1', phase: 'ended' } },
        { type: 'hook', hookEvent: 'PreToolUse', hookName: 'PreToolUse:Bash', exitCode: 2, outcome: 'error', stdout: '', stderr: 'no' },
      ])
    })
  })

  // Stop ends a turn with aborted_streaming while the model writes, or with aborted_tools while a tool
  // runs (a long Bash command); both are an interrupted turn, not a failed one. The recorded messages
  // carry only aborted_streaming (mutation-2026-12-13-r4 ticket 12).
  describe('a turn stopped by Stop is interrupted, whatever it was doing', () => {
    const stopped = (terminalReason: string) => ({
      type: 'result',
      subtype: 'error_during_execution',
      is_error: true,
      errors: [],
      duration_ms: 1200,
      num_turns: 2,
      total_cost_usd: 0.01,
      usage: { input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
      terminal_reason: terminalReason,
      uuid: 'u-1',
      session_id: 's-1',
    })

    it.each([
      ['aborted_tools', true],
      ['aborted_streaming', true],
      ['model_error', false],
    ])('a result that ended with %s gives interrupted %s', (terminalReason, interrupted) => {
      const events = sdkMessageToEvents(stopped(terminalReason), AT)
      expect(events).toEqual([
        {
          type: 'result',
          subtype: 'error_during_execution',
          isError: true,
          error: 'error_during_execution',
          text: null,
          costUsd: 0.01,
          durationMs: 1200,
          numTurns: 2,
          usage: { inputTokens: 10, outputTokens: 20, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
          terminalReason,
          interrupted,
        },
      ])
      for (const event of events) expect(model.agentEvent.safeParse(event).success).toBe(true)
    })
  })

  it('leaves only the model in src/shared/agent/events.ts', () => {
    expect(Object.keys(model)).not.toContain('sdkMessageToEvents')
    expect(Object.keys(model)).not.toContain('toolResultText')
    expect(Object.keys(model)).not.toContain('contextUsageOf')
  })
})

// The context breakdown in a getContextUsage({ detail: 'summary' }) answer (worfy-agent-activity
// ticket 07): the parts of the window with their tokens and, inside each, its largest items.
describe('the context breakdown of a getContextUsage() answer', () => {
  const numbers = { totalTokens: 98_400, maxTokens: 200_000, rawMaxTokens: 200_000, percentage: 49, autoCompactThreshold: 155_000, isAutoCompactEnabled: true }
  const five = { percentage: 49, totalTokens: 98_400, windowTokens: 200_000, autoCompactThreshold: 155_000, autoCompactEnabled: true }
  /** A category of an older CLI: no `id`, only the English name. */
  const row = (name: string, tokens: number, kind: Category['kind']): Category => ({ name, tokens, color: 'x', kind })
  /** A category as the installed SDK gives it, with its stable `id`. */
  const rowOf = (id: Category['id'], name: string, tokens: number, kind: Category['kind']): Category => ({ id, ...row(name, tokens, kind) })
  const full = {
    ...numbers,
    // The SDK's own order, which is not the order of the parts.
    categories: [
      rowOf('system_prompt', 'System prompt', 3_200, 'used'),
      rowOf('system_tools', 'System tools', 12_400, 'used'),
      rowOf('mcp_tools', 'MCP tools', 8_900, 'used'),
      rowOf('mcp_tools_deferred', 'MCP tools (deferred)', 20_000, 'deferred'),
      rowOf('custom_agents', 'Custom agents', 1_400, 'used'),
      rowOf('memory_files', 'Memory files', 9_700, 'used'),
      rowOf('skills', 'Skills', 2_300, 'used'),
      rowOf('messages', 'Messages', 60_500, 'used'),
      // A `used` row that is none of the seven parts.
      rowOf('mcp_instructions', 'MCP server instructions', 500, 'used'),
      rowOf('free_space', 'Free space', 56_600, 'free'),
      rowOf('autocompact_buffer', 'Autocompact buffer', 45_000, 'buffer'),
    ],
    gridRows: [],
    model: 'claude-opus-fake',
    memoryFiles: [
      { path: '/project/CLAUDE.md', type: 'Project', tokens: 2_100 },
      { path: '/memory/MEMORY.md', type: 'AutoMem', tokens: 6_800 },
      { path: '/project/rules.md', type: 'Project', tokens: 800 },
      // No tokens: not an item, though the part has room for five.
      { path: '/project/empty.md', type: 'Project', tokens: 0 },
    ],
    mcpTools: [
      { name: 'mcp__canvas__create_card', serverName: 'canvas', tokens: 1_200 },
      { name: 'mcp__canvas__list_nodes', serverName: 'canvas', tokens: 1_900 },
      // Six tools on one server: its five largest are its items.
      { name: 'mcp__canvas__move_node', serverName: 'canvas', tokens: 300 },
      { name: 'mcp__canvas__hide_node', serverName: 'canvas', tokens: 200 },
      { name: 'mcp__canvas__link_card', serverName: 'canvas', tokens: 150 },
      { name: 'mcp__canvas__update_node', serverName: 'canvas', tokens: 100 },
      { name: 'mcp__qmd__query', serverName: 'qmd', tokens: 1_600 },
      { name: 'mcp__browser__open', serverName: 'browser', tokens: 900, isLoaded: true },
      { name: 'mcp__browser__click', serverName: 'browser', tokens: 4_000, isLoaded: false },
    ],
    systemTools: [
      { name: 'Read', tokens: 1_400 },
      { name: 'Bash', tokens: 2_900 },
      { name: 'Agent', tokens: 2_600 },
      { name: 'Edit', tokens: 1_800 },
      { name: 'Grep', tokens: 900 },
      { name: 'Glob', tokens: 700 },
      { name: 'Write', tokens: 1_000 },
    ],
    systemPromptSections: [{ name: 'Environment', tokens: 400 }, { name: 'Core', tokens: 2_800 }],
    agents: [
      { agentType: 'reviewer', source: 'plugin', tokens: 400 },
      { agentType: 'implementer', source: 'plugin', tokens: 500 },
    ],
    skills: { totalSkills: 2, includedSkills: 2, tokens: 2_300, skillFrontmatter: [{ name: 'tdd', source: 'plugin', tokens: 900 }, { name: 'qmd', source: 'plugin', tokens: 1_400 }] },
    messageBreakdown: {
      toolCallTokens: 3_000,
      toolResultTokens: 41_200,
      attachmentTokens: 0,
      assistantMessageTokens: 11_000,
      userMessageTokens: 4_100,
      redirectedContextTokens: 0,
      unattributedTokens: 1_200,
      toolCallsByType: [],
      attachmentsByType: [],
    },
    apiUsage: null,
  } satisfies SDKControlGetContextUsageResponse

  it('has the parts in their fixed order, each with its largest items first, and the free space', () => {
    expect(contextUsageOf(full)).toEqual({
      ...five,
      breakdown: {
        parts: [
          {
            part: 'messages',
            name: 'Messages',
            tokens: 60_500,
            items: [
              { name: 'Tool results', tokens: 41_200 },
              { name: 'Assistant messages', tokens: 11_000 },
              { name: 'User messages', tokens: 4_100 },
              { name: 'Tool calls', tokens: 3_000 },
              { name: 'Unattributed', tokens: 1_200 },
            ],
          },
          {
            part: 'system_tools',
            name: 'System tools',
            tokens: 12_400,
            // The five largest of seven.
            items: [
              { name: 'Bash', tokens: 2_900 },
              { name: 'Agent', tokens: 2_600 },
              { name: 'Edit', tokens: 1_800 },
              { name: 'Read', tokens: 1_400 },
              { name: 'Write', tokens: 1_000 },
            ],
          },
          {
            part: 'memory_files',
            name: 'Memory files',
            tokens: 9_700,
            items: [
              { name: '/memory/MEMORY.md', tokens: 6_800 },
              { name: '/project/CLAUDE.md', tokens: 2_100 },
              { name: '/project/rules.md', tokens: 800 },
            ],
          },
          {
            part: 'mcp_tools',
            name: 'MCP tools',
            tokens: 8_900,
            // Servers by the tokens of their loaded tools; a deferred tool is not in the window.
            items: [
              {
                name: 'canvas',
                tokens: 3_850,
                items: [
                  { name: 'mcp__canvas__list_nodes', tokens: 1_900 },
                  { name: 'mcp__canvas__create_card', tokens: 1_200 },
                  { name: 'mcp__canvas__move_node', tokens: 300 },
                  { name: 'mcp__canvas__hide_node', tokens: 200 },
                  { name: 'mcp__canvas__link_card', tokens: 150 },
                ],
              },
              { name: 'qmd', tokens: 1_600, items: [{ name: 'mcp__qmd__query', tokens: 1_600 }] },
              { name: 'browser', tokens: 900, items: [{ name: 'mcp__browser__open', tokens: 900 }] },
            ],
          },
          { part: 'system_prompt', name: 'System prompt', tokens: 3_200, items: [{ name: 'Core', tokens: 2_800 }, { name: 'Environment', tokens: 400 }] },
          { part: 'skills', name: 'Skills', tokens: 2_300, items: [{ name: 'qmd', tokens: 1_400 }, { name: 'tdd', tokens: 900 }] },
          { part: 'custom_agents', name: 'Custom agents', tokens: 1_400, items: [{ name: 'implementer', tokens: 500 }, { name: 'reviewer', tokens: 400 }] },
          // A used row that is none of the seven keeps the SDK's name, after the known ones.
          { part: 'other', name: 'MCP server instructions', tokens: 500, items: [] },
        ],
        freeTokens: 56_600,
      },
    })
  })

  it('an answer without the breakdown keeps the five numbers as before, with no breakdown', () => {
    const bare: Record<string, unknown> = { ...full }
    delete bare.categories
    const usage = contextUsageOf(bare)
    expect(usage).toStrictEqual(five)
    expect(usage).not.toHaveProperty('breakdown')
  })

  it('a breakdown in a shape worfy does not know is dropped; the five numbers stay', () => {
    expect(contextUsageOf({ ...full, categories: [{ name: 'Messages' }] })).toStrictEqual(five)
    expect(contextUsageOf({ ...full, memoryFiles: 'none' })).toStrictEqual(five)
  })

  it('parts without their item lists have no items, and no free row is no free space', () => {
    const usage = contextUsageOf({ ...numbers, categories: [row('Messages', 20_000, 'used'), row('Memory files', 1_000, 'used')] })
    expect(usage?.breakdown).toEqual({
      parts: [
        { part: 'messages', name: 'Messages', tokens: 20_000, items: [] },
        { part: 'memory_files', name: 'Memory files', tokens: 1_000, items: [] },
      ],
      freeTokens: null,
    })
  })

  it('a part is found by its id when the CLI gives one, whatever its English name', () => {
    const renamed = full.categories.map((category) => (category.id === 'memory_files' ? { ...category, name: 'Memory' } : category))
    const memory = contextUsageOf({ ...full, categories: renamed })?.breakdown?.parts.find((part) => part.name === 'Memory')
    expect(memory).toEqual({
      part: 'memory_files',
      name: 'Memory',
      tokens: 9_700,
      items: [
        { name: '/memory/MEMORY.md', tokens: 6_800 },
        { name: '/project/CLAUDE.md', tokens: 2_100 },
        { name: '/project/rules.md', tokens: 800 },
      ],
    })
    // An id worfy does not know is no id: the name decides.
    const later = contextUsageOf({ ...numbers, categories: [{ ...row('Skills', 100, 'used'), id: 'skills_v2' }] })
    expect(later?.breakdown?.parts).toEqual([{ part: 'skills', name: 'Skills', tokens: 100, items: [] }])
    // An id the SDK knows that is none of the seven parts is `other`, whatever the name says.
    const instructions = contextUsageOf({ ...numbers, categories: [rowOf('mcp_instructions', 'MCP tools', 100, 'used')] })
    expect(instructions?.breakdown?.parts).toEqual([{ part: 'other', name: 'MCP tools', tokens: 100, items: [] }])
  })

  it('a category named like a key of every object is a part worfy does not know', () => {
    const usage = contextUsageOf({ ...numbers, categories: [row('constructor', 10, 'used'), row('__proto__', 20, 'used')] })
    expect(usage?.breakdown?.parts).toEqual([
      { part: 'other', name: 'constructor', tokens: 10, items: [] },
      { part: 'other', name: '__proto__', tokens: 20, items: [] },
    ])
  })

  it('the event takes the breakdown, and an event without one still parses', () => {
    const usage = contextUsageOf(full)
    expect(model.agentEvent.parse({ type: 'context', usage })).toEqual({ type: 'context', usage })
    expect(model.agentEvent.parse({ type: 'context', usage: five })).toEqual({ type: 'context', usage: five })
  })

  it('two usages with the same numbers but another breakdown are not the same', () => {
    const usage = contextUsageOf(full)
    const other = contextUsageOf({ ...full, systemTools: [{ name: 'Bash', tokens: 12_400 }] })
    expect(model.sameContextUsage(usage, contextUsageOf(full))).toBe(true)
    expect(model.sameContextUsage(usage, other)).toBe(false)
    expect(model.sameContextUsage(usage, five)).toBe(false)
    expect(model.sameContextUsage(five, { ...five })).toBe(true)
  })
})
