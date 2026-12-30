// The oneShot part of the Claude driver (src/main/vendors/claude/one-shot.ts, worfy-multi-vendor
// ticket 15): the Claude Code of the Project profile draft moved there from src/main/ipc/projects.ts
// (sdkDraftQuery). The regression check: the options the driver hands to the SDK's query() — above
// all allowedTools, disallowedTools, outputFormat and the Harness plugin — are the ones sdkDraftQuery
// handed before the move, both for the draft's request (claudeOneShotQuery) and for the neutral
// oneShot given the draft's read-only tools and schema (claudeOneShot), which the draft goes through
// since worfy-multi-vendor ticket 23. The SDK, the app, the login
// shell environment and the Harness on the machine are stood in: nothing starts Claude Code.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../../src/shared/agent/settings'
import type { CanUseToolHandler } from '../../src/main/agent/permissions'
import type { QueryRequest } from '../../src/main/agent/session'
import type { ClaudeOneShotRequest } from '../../src/main/vendors/claude/one-shot'

const mocks = vi.hoisted(() => ({
  calls: [] as { prompt: unknown; options: Record<string, unknown> }[],
  messages: [] as unknown[],
  closed: 0,
  /** Ends the stream of the next query without a message once released (a stopped request). */
  hold: null as Promise<void> | null,
}))

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: (params: { prompt: unknown; options: Record<string, unknown> }) => {
    mocks.calls.push(params)
    const messages = [...mocks.messages]
    const hold = mocks.hold
    return {
      async *[Symbol.asyncIterator]() {
        if (hold !== null) await hold
        else for (const message of messages) yield message
      },
      close: () => void (mocks.closed += 1),
    }
  },
}))
vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined } }))
vi.mock('../../src/main/agent/env', () => ({ agentEnv: () => Promise.resolve({ env: { PATH: '/usr/bin:/bin', HOME: '/home/someone', CLAUDE_CODE_DISABLE_ATTACHMENTS: '0' }, from: 'login-shell', error: null }) }))
// The plugin Harness on the machine: the Session gets the Harness copy of this build inline.
vi.mock('../../src/main/harness/locate', async (original) => ({ ...(await original<object>()), currentHarness: () => ({ kind: 'plugin' }) }))

const { claudeOneShot, claudeOneShotQuery, NO_MORE_READS, ONE_SHOT_DISALLOWED_TOOLS, readOnlyCanUseTool } = await import('../../src/main/vendors/claude/one-shot')
const { DRAFT_TOOLS, sessionSchema } = await import('../../src/main/projects/connect')
const { draftSessionOptions, sessionHarnessPlugin } = await import('../../src/main/vendors/claude/options')
const { currentHarness } = await import('../../src/main/harness/locate')
const { bundledHarnessDir } = await import('../../src/main/harness/bundled')
const { agentEnv } = await import('../../src/main/agent/env')
const { app } = await import('electron')

const SCHEMA = sessionSchema({ type: 'object', required: ['profile'], properties: { profile: { type: 'object' } } })
const FOLDER = '/repos/shop'

/**
 * What sdkDraftQuery of src/main/ipc/projects.ts gave the SDK before the move, written out as it
 * was: the draft Session's options with the Harness of this build.
 */
async function before(request: ClaudeOneShotRequest): Promise<Record<string, unknown>> {
  return draftSessionOptions({
    cwd: request.cwd,
    // Since worfy-polish ticket 371 no `@path` of the prompt attaches a file, past canUseTool.
    env: { ...(await agentEnv()).env, CLAUDE_CODE_DISABLE_ATTACHMENTS: '1' },
    runtime: { packaged: app.isPackaged, resourcesPath: process.resourcesPath, platform: process.platform, arch: process.arch },
    stderr: request.stderr,
    settings: request.settings,
    canUseTool: request.canUseTool,
    unattended: request.unattended,
    harnessPlugin: sessionHarnessPlugin(currentHarness().kind),
    outputFormat: request.outputFormat,
    allowedTools: request.allowedTools,
    disallowedTools: request.disallowedTools,
  }) as Record<string, unknown>
}

/** The options as data: a function becomes its key, so two option sets compare field by field. */
const snapshot = (options: Record<string, unknown>): unknown => JSON.parse(JSON.stringify(options, (key, value: unknown) => (typeof value === 'function' ? `[function ${key}]` : value)))

const prompt: QueryRequest['prompt'] = { [Symbol.asyncIterator]: async function* () {} }

/** A refusal of every tool outside the draft's: the canUseTool of the request below. */
const draftCanUseTool: CanUseToolHandler = readOnlyCanUseTool(DRAFT_TOOLS, 'The draft only reads files.')

/** The draft's request, as the draft built it before it moved onto oneShot. */
const draftRequest = (): ClaudeOneShotRequest => ({
  prompt,
  cwd: FOLDER,
  resume: undefined,
  stderr: () => undefined,
  settings: { ...DEFAULT_SETTINGS, permissionMode: 'default' },
  canUseTool: draftCanUseTool,
  unattended: false,
  outputFormat: { type: 'json_schema', schema: SCHEMA },
  allowedTools: DRAFT_TOOLS,
  disallowedTools: ONE_SHOT_DISALLOWED_TOOLS,
  harnessPlugin: sessionHarnessPlugin(currentHarness().kind),
})

const result = { type: 'result', subtype: 'success', result: 'done', structured_output: { profile: { name: 'shop' } } }

beforeEach(() => {
  mocks.calls.length = 0
  mocks.messages = []
  mocks.closed = 0
  mocks.hold = null
})

afterEach(() => vi.clearAllMocks())

describe('the draft through the oneShot part of the Claude driver', () => {
  it('claudeOneShotQuery gives query() the options sdkDraftQuery gave, the prompt as it is', async () => {
    const request = draftRequest()
    await claudeOneShotQuery(request)
    expect(mocks.calls).toHaveLength(1)
    const sent = mocks.calls[0]!
    expect(sent.prompt).toBe(prompt)
    expect(snapshot(sent.options)).toEqual(snapshot(await before(request)))
    // The four the ticket names, spelled out: a change of the reference above would hide them.
    expect(sent.options.allowedTools).toEqual(['Read', 'Glob', 'Grep'])
    expect(sent.options.disallowedTools).toEqual(['Bash', 'BashOutput', 'KillShell', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Task', 'Agent'])
    expect(sent.options.outputFormat).toEqual({ type: 'json_schema', schema: SCHEMA })
    expect(sent.options.plugins).toEqual([{ type: 'local', path: bundledHarnessDir(), skipMcpDiscovery: true }])
    expect(sent.options.canUseTool).toBe(draftCanUseTool)
    expect(sent.options.stderr).toBe(request.stderr)
  })

  it('claudeOneShot with the draft\'s read-only tools and schema gives query() the same options', async () => {
    mocks.messages = [result]
    await claudeOneShot('draft it', { cwd: FOLDER, harness: true, readOnlyTools: DRAFT_TOOLS, outputSchema: SCHEMA })
    const sent = mocks.calls[0]!
    expect(snapshot(sent.options)).toEqual(snapshot(await before(draftRequest())))
    // Its own canUseTool lets through the same tools and refuses the same ones.
    const canUseTool = sent.options.canUseTool as CanUseToolHandler
    const signal = new AbortController().signal
    for (const tool of ['Read', 'Glob', 'Grep', 'StructuredOutput']) expect((await canUseTool(tool, {}, { signal })).behavior, tool).toBe('allow')
    for (const tool of ['Bash', 'Write', 'Edit', 'WebFetch', 'Task', 'Agent', 'mcp__x__y', 'Skill']) expect((await canUseTool(tool, {}, { signal })).behavior, tool).toBe('deny')
  })
})

describe('claudeOneShot', () => {
  it('sends the prompt as one user message, tells the activity and answers the structured output', async () => {
    mocks.messages = [
      { type: 'system', subtype: 'init' },
      { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: `${FOLDER}/package.json` } }] } },
      result,
    ]
    const activity: string[] = []
    const answer = await claudeOneShot('draft it', { cwd: FOLDER, readOnlyTools: DRAFT_TOOLS, outputSchema: SCHEMA, onActivity: (text) => activity.push(text) })
    expect(answer).toEqual({ text: 'done', structured: { profile: { name: 'shop' } } })
    expect(activity).toEqual(['Claude Code started', `Read ${FOLDER}/package.json`, 'The draft is ready'])
    const sent: unknown[] = []
    for await (const message of mocks.calls[0]!.prompt as AsyncIterable<unknown>) sent.push(message)
    expect(sent).toEqual([{ type: 'user', message: { role: 'user', content: 'draft it' }, parent_tool_use_id: null }])
    expect(mocks.closed).toBe(1)
  })

  it('answers the tokens of the request, those of the cache among the input; what is no number is none', async () => {
    const usage = { input_tokens: 5, cache_creation_input_tokens: 200, cache_read_input_tokens: 3_000, output_tokens: 40, server_tool_use: {} }
    const spent = async (value: unknown): Promise<unknown> => {
      mocks.messages = [{ ...result, usage: value }]
      return (await claudeOneShot('x', { cwd: FOLDER, outputSchema: SCHEMA })).usage
    }
    expect(await spent(usage)).toEqual({ input: 3_205, output: 40 })
    expect(await spent({ input_tokens: 'many', output_tokens: -1 })).toEqual({ input: 0, output: 0 })
    expect(await spent(null)).toBeUndefined()
  })

  it('`isolated`: none of the settings of the person, the user\'s among them; the other options stay', async () => {
    mocks.messages = [result]
    const asked = { cwd: FOLDER, readFolders: [FOLDER], readOnlyTools: ['Read'], outputSchema: SCHEMA, maxReads: 2 }
    await claudeOneShot('x', asked)
    await claudeOneShot('x', { ...asked, isolated: true })
    const [with_, without] = mocks.calls.map(({ options }) => options)
    expect(with_!.settingSources).toEqual(['user'])
    expect(snapshot(without!)).toEqual(snapshot({ ...with_, settingSources: [] }))
    // The hook of worfy that counts the reads stays, so nothing may turn all hooks off.
    expect((without!.hooks as { PreToolUse: unknown[] }).PreToolUse).toHaveLength(1)
    expect(JSON.stringify(snapshot(without!))).not.toContain('disableAllHooks')
  })

  it('rejects when Claude Code ends without an answer or answers with an error', async () => {
    await expect(claudeOneShot('x', { cwd: FOLDER, outputSchema: SCHEMA })).rejects.toThrow('Claude Code ended before the answer')
    mocks.messages = [{ type: 'result', subtype: 'error_max_turns', errors: ['too long'] }]
    await expect(claudeOneShot('x', { cwd: FOLDER, outputSchema: SCHEMA })).rejects.toThrow('Claude Code gave no answer (error_max_turns: too long)')
    expect(mocks.closed).toBe(2)
  })

  it('a stopped request closes Claude Code and rejects; one stopped before it starts starts nothing', async () => {
    let release: () => void = () => undefined
    mocks.hold = new Promise<void>((resolve) => (release = resolve))
    const stop = new AbortController()
    const asked = claudeOneShot('x', { cwd: FOLDER, outputSchema: SCHEMA, signal: stop.signal })
    await vi.waitFor(() => expect(mocks.calls).toHaveLength(1))
    stop.abort()
    expect(mocks.closed).toBe(1)
    release()
    await expect(asked).rejects.toThrow('stopped')
    await expect(claudeOneShot('x', { cwd: FOLDER, outputSchema: SCHEMA, signal: stop.signal })).rejects.toThrow('stopped')
    expect(mocks.calls).toHaveLength(1)
  })

  it('a success without the structured answer is no answer; the first result ends the reading', async () => {
    mocks.messages = [{ type: 'result', subtype: 'success', result: 'text only' }, result]
    await expect(claudeOneShot('x', { cwd: FOLDER, outputSchema: SCHEMA })).rejects.toThrow('Claude Code gave no answer (success)')
    mocks.messages = [result, { type: 'result', subtype: 'error_during_execution' }]
    await expect(claudeOneShot('x', { cwd: FOLDER, outputSchema: SCHEMA })).resolves.toEqual({ text: 'done', structured: { profile: { name: 'shop' } } })
  })

  it('`maxReads`: a hook before every call lets so many through and refuses the next with «answer with what you have»; the answer itself is no call', async () => {
    mocks.messages = [result]
    await claudeOneShot('x', { cwd: FOLDER, readFolders: [FOLDER], readOnlyTools: ['Read', 'Grep'], outputSchema: SCHEMA, maxReads: 2 })
    const { PreToolUse } = mocks.calls[0]!.options.hooks as { PreToolUse: { matcher?: string; hooks: ((input: unknown, id: string, by: { signal: AbortSignal }) => Promise<unknown>)[] }[] }
    expect(PreToolUse).toHaveLength(1)
    expect(PreToolUse[0]!.matcher).toBeUndefined()
    const ask = (tool: string, input: unknown = {}): Promise<unknown> => PreToolUse[0]!.hooks[0]!({ tool_name: tool, tool_input: input, tool_use_id: 't', cwd: FOLDER }, 't', { signal: new AbortController().signal })
    const refusal = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: NO_MORE_READS } }
    // Through the hook only: canUseTool still decides, so nothing is allowed here.
    expect(await Promise.all(['Read', 'StructuredOutput', 'Grep', 'Read', 'StructuredOutput', 'Grep'].map((tool) => ask(tool)))).toEqual([{}, {}, {}, refusal, {}, refusal])
    // It checks the folders too: Claude Code need not ask canUseTool about a read.
    await claudeOneShot('x', { cwd: FOLDER, readFolders: [FOLDER], readOnlyTools: ['Read'], outputSchema: SCHEMA, maxReads: 2 })
    const guard = (mocks.calls[1]!.options.hooks as { PreToolUse: typeof PreToolUse }).PreToolUse[0]!.hooks[0]!
    const read = (path: string): Promise<unknown> => guard({ tool_name: 'Read', tool_input: { file_path: path }, tool_use_id: 't', cwd: FOLDER }, 't', { signal: new AbortController().signal })
    expect(await read(`${FOLDER}/a.ts`)).toEqual({})
    expect(await read('/repos/other.ts')).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: expect.stringContaining('outside the folders') as string } })
    // Each request counts its own, and one without a limit has no such hook.
    await claudeOneShot('x', { cwd: FOLDER, readFolders: [FOLDER], readOnlyTools: ['Read'], outputSchema: SCHEMA })
    expect(JSON.stringify(mocks.calls[2]!.options.hooks ?? null)).toBe(JSON.stringify((await before(draftRequest())).hooks ?? null))
  })

  it('a request without outputSchema is refused before Claude Code starts', async () => {
    await expect(claudeOneShot('x', { cwd: FOLDER })).rejects.toThrow(/outputSchema/)
    expect(mocks.calls).toHaveLength(0)
  })
})
