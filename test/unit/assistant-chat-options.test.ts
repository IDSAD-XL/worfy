// The Chat of the Assistant as a full Session (src/main/vendors/claude/assistant-chat-options.ts; worfy-polish ticket
// 556): the options it starts Claude Code with, what it does with a question of Claude Code, and that a wake and the Chat
// under «Only worfy's own data» start with the options they had before it. What Claude Code makes of them:
// test/contract/assistant-session-claude.test.ts.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { APP_TOOL_NAMES, appToolUseName, WORFY_APP_SERVER_NAME } from '../../src/shared/assistant/app-tools'
import type { AgentEvent } from '../../src/shared/agent/events'
import { PermissionGate } from '../../src/main/agent/permissions'
import { instructionsFor } from '../../src/main/mcp/app-instructions'
import { assistantChatOptions, CHAT_QUESTION_UNANSWERED, CHAT_QUESTION_WAIT_MS, chatCanUseTool, GH_TOKEN_RULES, secretFileRules } from '../../src/main/vendors/claude/assistant-chat-options'
import { assistantSessionOptions, type AssistantSessionOptionsInput } from '../../src/main/vendors/claude/assistant-session'
import type { ClaudeMcpServer } from '../../src/main/vendors/claude/mcp'
import { removeTestTree } from '../remove'

const ID = 'b6f0c3c4-5f00-4d4e-9b70-000000000001'
const server = { type: 'sdk', name: WORFY_APP_SERVER_NAME, instance: { connect: () => Promise.resolve() } } as unknown as ClaudeMcpServer
const functions = { type: 'sdk', name: 'worfy-functions', instance: { connect: () => Promise.resolve() } } as unknown as ClaudeMcpServer
const plugin = mkdtempSync(join(tmpdir(), 'worfy-chat-options-'))
writeFileSync(join(plugin, '.mcp.json'), JSON.stringify({ mcpServers: { qmd: { command: '${CLAUDE_PLUGIN_ROOT}/bin/qmd-mcp' } } }))
afterAll(() => removeTestTree(plugin))
afterEach(() => void vi.useRealTimers())

const input: AssistantSessionOptionsInput = {
  cwd: '/data/assistant/session',
  env: { PATH: '/usr/bin', HOME: '/home/someone', ANTHROPIC_API_KEY: 'made-up', ANTHROPIC_AUTH_TOKEN: 'made-up' },
  runtime: { packaged: false, resourcesPath: '/nowhere', platform: 'darwin', arch: 'arm64' },
  sessionId: ID,
  server,
  instructions: 'the instructions of worfy-app',
  harnessPlugin: plugin,
}
const gate = (events: AgentEvent[] = []) => new PermissionGate((event) => void events.push(event), () => undefined)
const full = (chat: 'new' | 'resume' = 'new') =>
  assistantChatOptions({ ...input, chat, freedom: { asker: gate(), directories: ['/code/shop', '/code/site'], refuse: (tool, given) => (tool === 'mcp__claude_ai_Atlassian__getJiraIssue' ? `refused ${JSON.stringify(given)}` : null) }, functions, dataFolders: ['/data'], harnessHomes: ['/home/someone/.claude/worfy-harness'] })

/** What a wake started Claude Code with before ticket 556, word for word. */
const WAKE = {
  cwd: '/data/assistant/session',
  env: { PATH: '/usr/bin', HOME: '/home/someone', CLAUDE_CODE_DISABLE_ATTACHMENTS: '1', WORFY_SESSION_KIND: 'assistant' },
  model: 'opus',
  sessionId: ID,
  persistSession: false,
  settingSources: [],
  systemPrompt: { type: 'preset', preset: 'claude_code', append: 'the instructions of worfy-app' },
  tools: [],
  mcpServers: { 'worfy-app': server },
  managedSettings: { allowManagedMcpServersOnly: true, allowedMcpServers: [] },
  allowedTools: APP_TOOL_NAMES.map(appToolUseName),
  disallowedTools: ['Bash', 'BashOutput', 'KillShell', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Task', 'Agent'],
  permissionMode: 'dontAsk',
  maxTurns: 40,
  plugins: [{ type: 'local', path: plugin, skipMcpDiscovery: true }],
}

it('a call worfy refuses the Chat is stopped by a hook, which holds under bypassPermissions too (worfy-polish 564)', async () => {
  const hook = full().hooks?.PreToolUse?.[0]?.hooks[0]
  const asked = (tool: string): unknown => hook?.({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { cloudId: 'c' }, tool_use_id: 't' } as never, 't', { signal: new AbortController().signal })
  await expect(asked('mcp__claude_ai_Atlassian__getJiraIssue')).resolves.toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: 'refused {"cloudId":"c"}' } })
  await expect(asked('Bash')).resolves.toEqual({})
})

describe('what stays as it was', () => {
  it('a wake: every option, and no other', () => {
    expect(assistantSessionOptions(input)).toStrictEqual(WAKE)
  })

  it("the Chat under «Only worfy's own data»: a wake's options, and its conversation", () => {
    const rest: Partial<typeof WAKE> = { ...WAKE }
    delete rest.sessionId
    // The cap of turns is a wake's alone (worfy-polish ticket 558).
    delete rest.maxTurns
    expect(assistantSessionOptions({ ...input, chat: 'resume' })).toStrictEqual({
      ...rest,
      resume: ID,
      persistSession: true,
      settings: { idleCompaction: false, showThinkingSummaries: true },
      env: { ...WAKE.env, CLAUDE_CODE_STARTUP_FAILURE_RESULTS: '1' },
      systemPrompt: { ...WAKE.systemPrompt, snapshot: false },
    })
  })

  it('their instructions of worfy-app: the lines for the full Chat are not in them, nor a marker', () => {
    const text = 'a\n<!-- own-data -->\nonly tools\n<!-- /own-data -->\n<!-- everything -->\nevery tool\n<!-- /everything -->\nb\n'
    expect(instructionsFor(text, false)).toBe('a\nonly tools\nb\n')
    expect(instructionsFor(text, true)).toBe('a\nevery tool\nb\n')
  })
})

describe('the Chat that may do everything', () => {
  it("has every built-in tool, the user's settings, skills and MCP servers, and the Harness plugin with its server", () => {
    const options = full()
    expect(options).not.toHaveProperty('tools')
    expect(options).not.toHaveProperty('allowedTools')
    // Nothing keeps the user's servers and the connectors of claude.ai out.
    expect(options).not.toHaveProperty('managedSettings')
    expect(options.settingSources).toEqual(['user'])
    expect(options.env).not.toHaveProperty('CLAUDE_CODE_DISABLE_ATTACHMENTS')
    expect(options.plugins).toEqual(WAKE.plugins)
    expect(options.mcpServers).toEqual({ 'worfy-app': server, 'worfy-functions': functions, plugin_worfy_qmd: { type: 'stdio', command: `${plugin}/bin/qmd-mcp` } })
    // What has no place in the chat, and nothing that reads, writes, runs or reaches the web.
    expect(options.disallowedTools).toEqual(['AskUserQuestion', 'EnterPlanMode', 'ExitPlanMode', 'ScheduleWakeup', 'Monitor', 'Workflow'])
  })

  it('works in its own folder with the folders of the Projects open, without questions of worfy', () => {
    const options = full()
    expect(options.cwd).toBe(input.cwd)
    expect(options.additionalDirectories).toEqual(['/code/shop', '/code/site'])
    expect([options.permissionMode, options.allowDangerouslySkipPermissions]).toEqual(['bypassPermissions', true])
    expect(options.canUseTool).toBeTypeOf('function')
    // An answer is as long as its work, and its hooks are among the steps the person sees (worfy-polish ticket 558).
    expect(options).not.toHaveProperty('maxTurns')
    expect(options.includeHookEvents).toBe(true)
  })

  it('is a kind of its own for the Harness, runs on the subscription, and leaves nothing behind its answer', () => {
    expect(full().env).toEqual({
      PATH: '/usr/bin',
      HOME: '/home/someone',
      WORFY_SESSION_KIND: 'assistant-chat',
      CLAUDE_CODE_STARTUP_FAILURE_RESULTS: '1',
      CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR: '1',
      CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1',
      CLAUDE_CODE_DISABLE_CRON: '1',
      CLAUDE_CODE_DISABLE_FILE_MENTIONS: '1',
    })
  })

  it('is one conversation, as before', () => {
    expect(full('new')).toMatchObject({ sessionId: ID, persistSession: true, settings: { idleCompaction: false, showThinkingSummaries: true }, systemPrompt: { snapshot: false } })
    expect(full('resume')).toMatchObject({ resume: ID, persistSession: true })
    expect(full('resume')).not.toHaveProperty('sessionId')
  })

  it("closes worfy's own keys and tokens to its file tools, by path", () => {
    expect(full().settings).toMatchObject({ permissions: { deny: expect.arrayContaining(['Read(//data/link/secrets.json*)', 'Edit(//data/integrations/.secrets.json*)', 'Read(//data/masking/store.json*)', 'Read(//home/someone/.claude/worfy-harness/secrets/**)', 'Edit(//home/someone/.claude/worfy-harness/secrets/**)', ...GH_TOKEN_RULES]) } })
    expect(secretFileRules(['C:\\Users\\someone\\AppData\\worfy (dev)'], ['C:\\Users\\someone\\.claude\\worfy-harness'], 'win32')).toEqual(expect.arrayContaining(['Read(//c/Users/someone/AppData/worfy ?dev?/link/secrets.json*)', 'Read(//c/Users/someone/.claude/worfy-harness/secrets/**)']))
  })
})

describe('what Claude Code asks about in the Chat', () => {
  const call = { command: 'rm -rf /code/shop' }
  const asked = (events: AgentEvent[]) => events.flatMap((event) => (event.type === 'permission_request' ? [event] : []))
  const request = () => ({ signal: new AbortController().signal, toolUseID: 'toolu_1', decisionReason: 'Dangerous rm' }) as never

  it.each([
    ['allow', { behavior: 'allow', updatedInput: call }],
    ['deny', { behavior: 'deny', message: 'The user denied this tool call in worfy.' }],
  ])('%s: Allow and Deny are offered, never «always», and the answer goes back', async (pick, answer) => {
    const events: AgentEvent[] = []
    const asker = gate(events)
    const result = chatCanUseTool(asker)('Bash', call, request())
    const [open] = asked(events)
    expect(open?.options.map((option) => option.kind)).toEqual(['allow', 'deny'])
    asker.answer(open!.requestId, open!.options.find((option) => option.kind === pick)!.id)
    expect(await result).toEqual(answer)
    // The next one of the same command asks again.
    void chatCanUseTool(asker)('Bash', call, request())
    expect(asked(events)).toHaveLength(2)
  })

  it('without an answer the call is refused, not made, and the model is told to end; the question is gone', async () => {
    vi.useFakeTimers()
    const asker = gate()
    const result = chatCanUseTool(asker)('Bash', call, request())
    await vi.advanceTimersByTimeAsync(CHAT_QUESTION_WAIT_MS - 1)
    expect(asker.pending).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(await result).toEqual({ behavior: 'deny', message: CHAT_QUESTION_UNANSWERED })
    expect(asker.pending).toBe(0)
  })
})
