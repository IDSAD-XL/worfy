// The Session of the Assistant on the real Claude Code (worfy-assistant ticket 10; ADR-0114, point 2 and boundary 1):
// the Agent SDK's own binary, started with the options worfy gives the Assistant (assistantSessionOptions), against a
// local stand-in of the Messages API (messages-api-stand-in.ts). No model is called, nothing leaves the machine, and
// Claude Code's HOME is a temporary folder: nothing is written under the real ~/.claude.
//
// The unit test of the options reads what goes into the SDK; this one shows what Claude Code does with it:
// - a tool of worfy-app the "model" calls runs its handler (allowedTools under dontAsk lets it through);
// - a call of Bash is refused, and its command never runs (the Session has no built-in tool at all).
// And the Chat (worfy-polish ticket 371): what a resumed Session keeps and takes anew, /compact, and a refused resume;
// and that `@path` in a prompt worfy writes brings no file with it, for the Chat, a wake and the single requests
// (src/main/vendors/claude/attachments.ts), whose Claude Code is this same one.
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { query, type Options } from '@anthropic-ai/claude-agent-sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { appToolUseName } from '../../src/shared/assistant/app-tools'
import type { UsageCallInput } from '../../src/shared/assistant/budget'
import type { SessionMemoryPart } from '../../src/main/assistant/duties/memory'
import { CHAT_COMPACT_AFTER_MS, type MessageFollower } from '../../src/main/assistant/session/chat'
import type { StepEvent } from '../../src/main/assistant/session/chat-steps'
import { memoryChatState } from '../../src/main/assistant/session/chat-store'
import { SessionMemory } from '../../src/main/assistant/session/memory'
import { AssistantSessions, type AssistantQuery, type AssistantSessionSpec } from '../../src/main/assistant/session/runner'
import { ASSISTANT_SESSION_MODEL, assistantSessionOptions } from '../../src/main/vendors/claude/assistant-session'
import { ASSISTANT_SESSION_KIND, SESSION_KIND_VARIABLE } from '../../src/main/vendors/claude/options'
import { assistantChatOptions } from '../../src/main/vendors/claude/assistant-chat-options'
import type { ChatFreedomSource } from '../../src/main/assistant/session/freedom'
import { ChatQuestions } from '../../src/main/assistant/session/question'
import { claudeEnv, startMessagesApiStandIn, startScriptedStandIn, type ScriptedChain, type ScriptedToolUse } from '../../src/main/harness/contract/messages-api-stand-in'
import { ms } from '../time-scale'

vi.mock('electron', () => ({ app: { on: () => undefined, isPackaged: false, getAppPath: () => '/nowhere' } }))
// No login shell. And what a test changes in the options of a single request, which start query() themselves.
vi.mock('../../src/main/agent/env', async (original) => ({ ...(await original<object>()), agentEnv: () => Promise.resolve({ env: {}, from: 'login-shell', error: null }) }))
const single = vi.hoisted(() => ({ options: null as ((options: Options) => Options) | null }))
vi.mock('@anthropic-ai/claude-agent-sdk', async (original) => {
  const sdk = await original<typeof import('@anthropic-ai/claude-agent-sdk')>()
  return { ...sdk, query: (params: Parameters<typeof sdk.query>[0]) => sdk.query(single.options === null ? params : { ...params, options: single.options(params.options ?? {}) }) }
})

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  single.options = null
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

/** Waits for `child` to exit: SIGTERM at once, SIGKILL after 5 s. */
async function ended(child: ChildProcess | null): Promise<void> {
  if (child === null || child.exitCode !== null || child.signalCode !== null) return
  const exited = new Promise<void>((done) => child.once('exit', () => done()))
  child.kill('SIGTERM')
  const late = setTimeout(() => child.kill('SIGKILL'), 5_000)
  await exited
  clearTimeout(late)
}

/**
 * One Session of the Assistant on the real Claude Code whose "model" writes `call` once. The server worfy-app is the
 * real one over a real SessionMemory; every other part of it throws: this test reaches only the memory.
 */
async function session(call: ScriptedToolUse) {
  const standIn = await startMessagesApiStandIn(call, { unoffered: true })
  const home = mkdtempSync(join(tmpdir(), 'worfy-assistant-home-'))
  const cwd = mkdtempSync(join(tmpdir(), 'worfy-assistant-cwd-'))
  cleanups.push(async () => {
    await standIn.close()
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    await rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })
  let kept: SessionMemoryPart = {}
  const memory = new SessionMemory({ store: { read: () => kept, write: (part) => void (kept = part) }, now: () => Date.parse('2026-11-25T10:00:00Z'), id: () => 'memo-1' })
  const used: string[] = []
  const deps = new Proxy({ memory } as Record<string, unknown>, {
    get: (target, key) => {
      if (key in target) return target[key as string]
      return () => {
        used.push(String(key))
        throw new Error(`not in this test: ${String(key)}`)
      }
    },
  })
  const [{ worfyAppServer }, { claudeMcpServer }] = await Promise.all([import('../../src/main/mcp/app-server'), import('../../src/main/vendors/claude/mcp')])
  const server = await claudeMcpServer(worfyAppServer(deps as never))
  const options = assistantSessionOptions({
    cwd,
    env: {},
    runtime: { packaged: false, resourcesPath: '/nowhere', platform: process.platform, arch: process.arch },
    sessionId: 'b6f0c3c4-5f00-4d4e-9b70-000000000010',
    server,
    instructions: 'You are the Assistant of worfy in a test.',
    harnessPlugin: null,
  })
  const stderr: string[] = []
  // The test spawns Claude Code itself, to hold its process: the SDK's close() sends SIGTERM only after a grace timer
  // that does not keep the test worker alive, so a Claude Code waiting on its API could outlive the run.
  let child: ChildProcess | null = null
  const run = query({
    prompt: 'worfy woke you.',
    // The stand-in in place of the subscription: the environment of the test, with the kind worfy gives the Session.
    options: {
      ...options,
      env: { ...claudeEnv(standIn, home), [SESSION_KIND_VARIABLE]: ASSISTANT_SESSION_KIND },
      stderr: (data) => stderr.push(data),
      spawnClaudeCodeProcess: ({ command, args, cwd: dir, env }) => (child = spawn(command, args, { cwd: dir, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })),
    },
  })
  // On every way out — a result, a failed expectation, a test that timed out (afterEach runs this first, before the
  // stand-in closes) — the query is closed and Claude Code is gone before the next step.
  const stop = async (): Promise<void> => {
    run.close()
    await ended(child)
  }
  cleanups.unshift(stop)
  try {
    for await (const message of run) if (message.type === 'result') break
  } finally {
    await stop()
  }
  return { standIn, memoryPart: () => kept, used, stderr: stderr.join(''), cwd }
}

describe('the Session of the Assistant on the real Claude Code', () => {
  it('a tool of worfy-app the model calls runs its handler: dontAsk lets the allowed tools through', async () => {
    const call = { id: 'toolu_note_1', name: appToolUseName('memory_note'), input: { kind: 'answer', topic: 'work hours', text: 'I start at 10 on Mondays' } }
    const { standIn, memoryPart, used, stderr } = await session(call)
    const result = standIn.toolResult()
    expect(result, `no tool result came; stderr: ${stderr}`).not.toBeNull()
    expect(result?.is_error, JSON.stringify(result?.content)).toBeUndefined()
    expect(memoryPart().answers).toEqual([{ id: 'memo-1', topic: 'work hours', text: 'I start at 10 on Mondays', at: Date.parse('2026-11-25T10:00:00Z') }])
    expect(used).toEqual([])
    // Only worfy-app's tools are offered, besides what the SDK adds to find deferred tools.
    const builtIn = standIn.toolsOffered().filter((name) => !name.startsWith('mcp__worfy-app__'))
    for (const name of ['Bash', 'Write', 'Edit', 'Read', 'WebFetch', 'WebSearch', 'Task', 'Agent']) expect(builtIn).not.toContain(name)
  })

  it('a call of Bash is refused, and its command never runs', async () => {
    const marker = join(tmpdir(), `worfy-assistant-bash-ran-${process.pid}-${Date.now()}`)
    const call = { id: 'toolu_bash_1', name: 'Bash', input: { command: `touch '${marker}'`, description: 'touch a file' } }
    const { standIn, stderr } = await session(call)
    const result = standIn.toolResult()
    expect(standIn.offered()).toBe(false)
    expect(result, `no tool result came; stderr: ${stderr}`).not.toBeNull()
    expect(result?.is_error).toBe(true)
    expect(existsSync(marker)).toBe(false)
  })
})

/**
 * The Chat of the Assistant (src/main/assistant/session/chat.ts; worfy-polish ticket 371) over the real Claude Code: one
 * stand-in, one temporary HOME, where the transcripts of the conversation lie, and one cwd. worfy starts a Claude Code for
 * each message and lets it end by itself; each is ended in the cleanup whatever became of it.
 */
async function chat(chains: ScriptedChain[] = []) {
  const standIn = await startScriptedStandIn(chains)
  // The real paths: Claude Code names a transcript's folder by the real path of its cwd.
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-assistant-home-')))
  const cwd = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-assistant-cwd-')))
  cleanups.push(async () => {
    await standIn.close()
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    await rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })
  const { claudeMcpServer } = await import('../../src/main/vendors/claude/mcp')
  const c = {
    standIn,
    /** What the next Claude Code gets: a new build, or a changed setting, between two messages. */
    instructions: 'You are the Assistant of worfy in a test.',
    tool: 'items_list',
    model: ASSISTANT_SESSION_MODEL as string,
    now: Date.parse('2026-12-24T10:00:00Z'),
    specs: [] as AssistantSessionSpec[],
    calls: [] as UsageCallInput[],
    logs: [] as string[],
    store: memoryChatState(),
    /** The Harness plugin of the Session: its hooks bring the rules. */
    plugin: null as string | null,
    /** An answer of the user in the memory, which every new Session is told. */
    remembered: '',
    /** What the next Claude Code gets on top of claudeEnv. */
    env: {} as Record<string, string>,
    /** What the Chat may do (worfy-polish ticket 556); null: only worfy's own data. */
    freedom: null as ChatFreedomSource | null,
    /** worfy's data folder, whose keys are denied to the full Chat. */
    data: join(home, 'worfy-data'),
    home,
    transcripts: () => join(home, '.claude', 'projects'),
  }
  const start = async (spec: AssistantSessionSpec, prompt: string): Promise<AssistantQuery> => {
    c.specs.push(spec)
    const server = await claudeMcpServer({ name: 'worfy-app', version: '1', tools: [{ name: c.tool, description: 'A tool of the test.', shape: {}, call: () => Promise.resolve({ content: [{ type: 'text', text: 'ok' }] }) }] })
    const functions = await claudeMcpServer({ name: 'worfy-functions', version: '1', tools: [{ name: 'worfy_find', description: 'A tool of the test.', shape: {}, call: () => Promise.resolve({ content: [{ type: 'text', text: 'ok' }] }) }] })
    const input = {
      cwd,
      env: {},
      runtime: { packaged: false, resourcesPath: '/nowhere', platform: process.platform, arch: process.arch },
      sessionId: spec.sessionId,
      ...(spec.chat === undefined ? {} : { chat: spec.chat }),
      server,
      instructions: c.instructions,
      harnessPlugin: c.plugin,
    }
    // As claudeAssistantQuery chooses.
    const options =
      spec.chat !== undefined && spec.freedom !== undefined ? assistantChatOptions({ ...input, chat: spec.chat, freedom: spec.freedom, functions, dataFolders: [c.data], harnessHomes: [join(c.data, 'harness-home')] }) : assistantSessionOptions(input)
    let child: ChildProcess | null = null
    const run = query({
      prompt,
      // The options' own variables (the kind of the Session, how a failed start is told) over the test's environment.
      options: {
        ...options,
        model: c.model,
        env: { ...claudeEnv(standIn, home), ...c.env, ...options.env },
        spawnClaudeCodeProcess: ({ command, args, cwd: dir, env }) => (child = spawn(command, args, { cwd: dir, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })),
      },
    })
    cleanups.unshift(async () => {
      run.close()
      await ended(child)
    })
    return run
  }
  let ids = 0
  let wakes = 0
  const worfy = (): AssistantSessions =>
    new AssistantSessions({
      start,
      memory: () => ({ pauseAfter: null, duties: {}, rules: [], proposals: [], commitments: [], answers: c.remembered === '' ? [] : [{ id: 'a-1', topic: 'notes', text: c.remembered, at: '2026-12-24T09:00:00.000Z' }] }),
      ledger: { noteCall: (call) => void c.calls.push(call), noteWake: () => undefined },
      itemRecord: (item) => ({ id: item.id }),
      chat: { store: c.store, mayCompact: () => true, limits: () => ({ windows: {} }), now: () => c.now, ...(c.freedom === null ? {} : { freedom: c.freedom }) },
      newId: () => `b6f0c3c4-5f00-4d4e-9b70-0000000003${String(++ids).padStart(2, '0')}`,
      log: (message) => void c.logs.push(message),
    })
  let sessions = worfy()
  cleanups.unshift(() => Promise.resolve(sessions.stop()))
  return Object.assign(c, {
    say: (text: string, follow?: MessageFollower) => sessions.message(() => ({ type: 'wake', id: `wake-${++wakes}`, reason: 'user', at: c.now, items: [] }), text, follow),
    wake: () => sessions.wake({ type: 'wake', id: `wake-${++wakes}`, reason: 'batch', at: c.now, items: [] }),
    /** Another worfy over the same data. */
    restart: () => {
      sessions.stop()
      sessions = worfy()
    },
  })
}

/** The Harness plugin of this checkout. */
const PLUGIN = resolve(import.meta.dirname, '..', '..', 'harness')

describe('the Chat of the Assistant on the real Claude Code: one conversation (worfy-polish ticket 371)', () => {
  it('a resumed Session keeps its id and what was said, and takes the model, the rules and the tools of the new start; its cost is a running total', async () => {
    const c = await chat()
    const first = await c.say('The plan is called Blue Heron.')
    expect(first, c.logs.join('\n')).toMatchObject({ outcome: 'answered', text: 'done' })
    c.restart()
    Object.assign(c, { instructions: 'You are the Assistant of a newer worfy.', tool: 'projects_list', model: 'sonnet' })
    const second = await c.say('What is it called?')
    expect(second, c.logs.join('\n')).toMatchObject({ outcome: 'answered', sessionId: first.sessionId })
    expect(c.specs.map((spec) => spec.chat)).toEqual(['new', 'resume'])

    const [one, two] = [c.standIn.requests()[0]!, c.standIn.requests().at(-1)!]
    // The first message, its answer and the second one reach the model.
    expect(two.messages.join('\n')).toMatch(/Blue Heron[\s\S]*\ndone\n[\s\S]*What is it called\?/u)
    expect(one.system).toContain('You are the Assistant of worfy in a test.')
    expect(two.system).toContain('You are the Assistant of a newer worfy.')
    expect(two.system).not.toContain('You are the Assistant of worfy in a test.')
    expect(two.tools).toContain('mcp__worfy-app__projects_list')
    expect(two.tools).not.toContain('mcp__worfy-app__items_list')
    expect([one.model, two.model]).toEqual([expect.stringContaining('opus'), expect.stringContaining('sonnet')])
    // The same request twice: were the totals of Claude Code taken as the cost of a message, the second would cost double.
    expect(c.calls).toHaveLength(2)
    expect(c.calls[0]!.usage.outputTokens).toBeGreaterThan(0)
    expect(c.calls[1]!.usage.outputTokens).toBe(c.calls[0]!.usage.outputTokens)
    expect(c.store.read().conversation?.spent.usage.outputTokens).toBe(2 * c.calls[0]!.usage.outputTokens)
  }, ms(60_000))

  it('/compact after the pause replaces the conversation by its summary, in the same Session, and the next message goes on from it', async () => {
    const c = await chat()
    c.plugin = PLUGIN
    const { sessionId } = await c.say('The plan is called Blue Heron.')
    await c.say('It starts on Monday.')
    // A long conversation, by what worfy keeps of it; then the pause, and a worfy that starts within the hour.
    const kept = c.store.read()
    c.store.write({ ...kept, conversation: { ...kept.conversation!, contextTokens: 100_000 } })
    c.now += CHAT_COMPACT_AFTER_MS
    c.restart()
    await vi.waitFor(() => expect(c.calls.at(-1), c.logs.join('\n')).toMatchObject({ kind: 'wake' }), { timeout: ms(45_000), interval: 50 })
    expect(c.logs).toEqual([])
    const compacted = c.store.read().conversation!
    expect(compacted).toMatchObject({ sessionId, compacted: true, memory: null })
    expect(compacted.contextTokens).toBeLessThan(100_000)
    // The compaction asked the model, and is counted: its `usage` alone says nothing of it.
    expect(c.calls.at(-1)!.usage.outputTokens).toBeGreaterThan(0)

    expect(await c.say('When does it start?')).toMatchObject({ outcome: 'answered', sessionId })
    const last = c.standIn.requests().at(-1)!.messages.join('\n')
    expect(last).toMatch(/being continued from a previous conversation/u)
    expect(last).toContain('When does it start?')
    expect(last).not.toContain('It starts on Monday.')
    // The Harness tells the model that writes a summary, on Claude Code's own compaction too, to keep other people's
    // text apart; after it the rules of the Assistant come again.
    const summary = c.standIn.toolFree().concat(c.standIn.requests()).filter((request) => request.last.includes('compaction rules of the Assistant'))
    // The stand-in's «done» is no summary, so Claude Code asks once more.
    expect(summary.length).toBeGreaterThan(0)
    for (const { last: asked } of summary) expect(asked).not.toContain('worfy Harness — compaction rules\n')
    expect(last).toContain('worfy Harness — assistant rules')
  }, ms(90_000))

  it('a Session whose transcript is gone is refused before the message goes: a new one takes it, once', async () => {
    const c = await chat()
    const first = await c.say('The plan is called Blue Heron.')
    c.restart()
    await rm(c.transcripts(), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    const second = await c.say('What is it called?')
    expect(second, c.logs.join('\n')).toMatchObject({ outcome: 'answered' })
    expect(second.sessionId).not.toBe(first.sessionId)
    expect(c.specs.map((spec) => spec.chat)).toEqual(['new', 'resume', 'new'])
    expect(c.standIn.requests().filter((request) => request.messages.join('\n').includes('What is it called?'))).toHaveLength(1)
  }, ms(60_000))
})

describe('the Chat that may do everything, on the real Claude Code (worfy-polish ticket 556)', () => {
  /** A Chat with everything allowed, over a Project's folder of the test; the person answers through `questions`. */
  async function fullChat(...calls: ScriptedToolUse[]) {
    const c = await chat([{ marker: 'Please do it', calls }])
    const project = join(c.home, 'project')
    const questions = new ChatQuestions()
    mkdirSync(join(c.data, 'link'), { recursive: true })
    mkdirSync(join(project, 'build'), { recursive: true })
    writeFileSync(join(project, 'notes.txt'), 'notes of the project')
    c.freedom = {
      rights: () => 'everything',
      freedom: () => ({ asker: questions.asker, directories: [project] }),
      facts: () => Promise.resolve({ timeZone: 'Europe/Lisbon', language: 'en', skills: '/skills', projects: [] }),
      over: () => questions.cancel(),
      waits: () => questions.open().length > 0,
    }
    c.restart()
    return Object.assign(c, { project, questions, result: (at = 0) => JSON.stringify(c.standIn.toolResult(calls[at]?.id ?? '')) })
  }
  const tool = (name: string, input: Record<string, unknown>, id = 'toolu_full_1'): ScriptedToolUse => ({ id, name, input })

  it("runs Bash without a question and has every tool of a Session, the user's skills and worfy's facts; a wake beside it has worfy-app alone", async () => {
    const c = await fullChat(tool('Bash', { command: 'echo made-by-$((40 + 2))', description: 'Print a word' }))
    const skill = join(c.home, '.claude', 'skills', 'weekly-digest')
    mkdirSync(skill, { recursive: true })
    writeFileSync(join(skill, 'SKILL.md'), '---\nname: weekly-digest\ndescription: Writes the digest of the week.\n---\nWrite it.\n')
    expect(await c.say('Please do it'), c.logs.join('\n')).toMatchObject({ outcome: 'answered' })
    expect(c.result()).toContain('made-by-42')
    expect(c.questions.open()).toEqual([])
    const [first] = c.standIn.requests()
    expect(first!.tools).toEqual(expect.arrayContaining(['Bash', 'Read', 'Write', 'Edit', 'Skill', 'Agent', 'ToolSearch']))
    // The others are named to the model, which loads them with ToolSearch, as in any Session.
    for (const name of ['WebFetch', 'WebSearch', 'mcp__worfy-app__items_list', 'mcp__worfy-functions__worfy_find']) expect(first!.messages.join('\n')).toContain(name)
    for (const name of ['AskUserQuestion', 'EnterPlanMode', 'ExitPlanMode', 'CronCreate', 'ScheduleWakeup', 'Workflow']) expect(first!.tools).not.toContain(name)
    expect(`${first!.system}\n${first!.messages.join('\n')}`).toContain('Writes the digest of the week.')
    expect(first!.messages.join('\n')).toContain('Europe/Lisbon')

    expect(await c.wake()).toMatchObject({ outcome: 'answered' })
    const wake = c.standIn.requests().at(-1)!
    for (const name of ['Bash', 'Read', 'Write', 'Edit', 'Skill', 'Agent', 'WebFetch']) expect(wake.tools).not.toContain(name)
    expect(wake.messages.join('\n')).not.toContain('Europe/Lisbon')
  }, ms(90_000))

  it('reads a file of a Project, and not the keys of worfy', async () => {
    const open = await fullChat()
    const read = await fullChat(tool('Read', { file_path: join(open.project, 'notes.txt') }))
    expect(await read.say('Please do it'), read.logs.join('\n')).toMatchObject({ outcome: 'answered' })
    expect(read.result()).toContain('notes of the project')
  }, ms(60_000))

  it.each(['secrets.json', '.secrets.json.1.2.tmp'])('is refused %s of the link', async (name) => {
    const call = tool('Read', { file_path: '' })
    const c = await fullChat(call)
    const file = join(c.data, 'link', name)
    call.input.file_path = file
    writeFileSync(file, 'a key of the test')
    expect(await c.say('Please do it'), c.logs.join('\n')).toMatchObject({ outcome: 'answered' })
    expect(c.standIn.toolResult(call.id)?.is_error).toBe(true)
    expect(c.result()).not.toContain('a key of the test')
  }, ms(60_000))

  it.each(['gh auth token', 'gh auth status --show-token', 'gh auth status --hostname github.example.com -t'])('is refused `%s`, which prints a token', async (command) => {
    const c = await fullChat(tool('Bash', { command, description: 'Look at the account' }))
    const bin = join(c.home, 'bin')
    mkdirSync(bin)
    writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho gho_TESTSENTINEL\n', { mode: 0o755 })
    c.env = { PATH: `${bin}${delimiter}${process.env.PATH ?? ''}` }
    expect(await c.say('Please do it'), c.logs.join('\n')).toMatchObject({ outcome: 'answered' })
    expect(c.standIn.toolResult('toolu_full_1')?.is_error, c.result()).toBe(true)
    expect(c.result()).not.toContain('TESTSENTINEL')
  }, ms(60_000))

  it('tells its steps while it works; stopped in the middle of a command, the conversation goes on with the next message', async () => {
    const call = tool('Bash', { command: 'sleep 20', description: 'Wait' })
    const c = await fullChat(call)
    const steps: StepEvent[] = []
    const stop = new AbortController()
    const said = c.say('Please do it', { signal: stop.signal, onSteps: (some) => void steps.push(...some) })
    await vi.waitFor(() => expect(steps, c.logs.join('\n')).toContainEqual(expect.objectContaining({ type: 'tool_use', id: call.id, name: 'Bash' })), { timeout: ms(30_000), interval: 50 })
    stop.abort()
    const first = await said
    expect(first).toMatchObject({ outcome: 'interrupted', acted: true })
    // Should Claude Code forget the call it was in, the stand-in asks for it again.
    call.input.command = 'echo at once'
    expect(await c.say('What did you do?'), c.logs.join('\n')).toMatchObject({ outcome: 'answered', sessionId: first.sessionId })
    const last = c.standIn.requests().at(-1)!.messages.join('\n')
    expect(last).toContain('Please do it')
    expect(last).toContain('The user stopped your last answer here with Stop')
  }, ms(90_000))

  it.each(['deny', 'nobody'] as const)('asks before an `rm -rf` it cannot check, and does not do it without a yes (%s)', async (answer) => {
    const call = tool('Bash', { command: '', description: 'Delete the build' })
    const c = await fullChat(call)
    // What it deletes is known only when it runs; without the folder, the test's own, it deletes nothing.
    call.input.command = `cd '${join(c.project, 'build')}' && rm -rf *`
    writeFileSync(join(c.project, 'build', 'kept.txt'), 'kept')
    const said = c.say('Please do it')
    await vi.waitFor(() => expect(c.questions.open(), c.logs.join()).toHaveLength(1), { timeout: ms(10_000), interval: 50 })
    const [question] = c.questions.open()
    expect(question).toMatchObject({ toolName: 'Bash', input: { command: call.input.command } })
    expect(question!.options.map((option) => option.kind)).toEqual(['allow', 'deny'])
    if (answer === 'deny') {
      c.questions.answer(question!.requestId, question!.options[1]!.id)
      expect(await said).toMatchObject({ outcome: 'answered' })
      expect(c.result()).toContain('denied')
    } else {
      // worfy quits, or the Assistant is turned off, with the question open.
      c.restart()
      expect(await said).toMatchObject({ outcome: 'stopped' })
      expect(c.questions.open()).toEqual([])
    }
    expect(existsSync(join(c.project, 'build', 'kept.txt'))).toBe(true)
  }, ms(60_000))

  it('gets rules of its own, and `gh` in a folder of a Project runs under the account of that Project; a wake keeps its rules', async () => {
    const call = tool('Bash', { command: '', description: 'List the pull requests' })
    const c = await fullChat(call, tool('Bash', { command: 'echo "in $PWD"', description: 'Say the folder' }, 'toolu_full_2'))
    const bin = join(c.home, 'bin')
    const log = join(c.home, 'gh.log').replaceAll('\\', '/')
    mkdirSync(bin)
    // A gh with one signed in account and a bin/profile that names it for the Project's folder alone.
    writeFileSync(join(bin, 'gh'), `#!/bin/sh\nif [ "$1 $2" = "auth token" ]; then echo gho_TESTSENTINEL_"$4"; exit; fi\necho "$GH_TOKEN $*" >>"${log}"\necho listed\n`, { mode: 0o755 })
    writeFileSync(join(c.home, 'profile.mjs'), `const at = process.argv.indexOf('-C') + 1\nif (!process.argv[at].includes('project')) process.exit(3)\nconsole.log('shop-org')\n`)
    c.env = { PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`, CLAUDE_PROFILE_BIN: join(c.home, 'profile.mjs') }
    c.plugin = PLUGIN
    call.input.command = `cd '${c.project}' && gh pr list && command -v gh`
    expect(await c.say('Please do it'), c.logs.join('\n')).toMatchObject({ outcome: 'answered' })
    expect(c.result()).toContain('listed')
    expect(readFileSync(log, 'utf8')).toBe('gho_TESTSENTINEL_shop-org pr list\n')
    // The token is the program's alone: not in what the model reads, nor in what worfy logs.
    expect(JSON.stringify(c.standIn.requests()) + c.result() + c.logs.join()).not.toContain('gho_TESTSENTINEL')
    // Each command starts in the Assistant's folder again.
    expect(c.result(1)).toContain('worfy-assistant-cwd-')
    const told = c.standIn.requests()[0]!.messages.join('\n')
    expect(told).toContain('worfy Harness — assistant-chat rules')
    expect(told).toContain('worfy Harness — common rules')
    expect(told).not.toContain('worfy Harness — assistant rules')

    expect(await c.wake()).toMatchObject({ outcome: 'answered' })
    const wake = c.standIn.requests().at(-1)!.messages.join('\n')
    expect(wake).toContain('worfy Harness — assistant rules')
    for (const part of ['assistant-chat', 'common']) expect(wake).not.toContain(`worfy Harness — ${part} rules`)
  }, ms(90_000))

  it('takes `@path` in what worfy writes as text, though its attachments are on', async () => {
    const c = await fullChat()
    writeFileSync(join(c.home, 'private.txt'), 'the words inside the file')
    c.remembered = `Look at @${join(c.home, 'private.txt')} first`
    expect(await c.say('Hello'), c.logs.join('\n')).toMatchObject({ outcome: 'answered' })
    const sent = c.standIn.requests()[0]!.messages.join('\n')
    expect(sent).toContain('private.txt')
    expect(sent).not.toContain('the words inside the file')
  }, ms(60_000))
})

describe('an answer that did not come, on the real Claude Code (worfy-polish ticket 371)', () => {
  // What the service says goes to nobody: anything could be in it.
  const SAID = 'words of the service'

  it.each([
    ['sign-in', { status: 401, type: 'authentication_error', message: SAID }],
    // What names no Limits is no refusal by them.
    ['service', { status: 429, type: 'rate_limit_error', message: SAID }],
    ['service', { status: 529, type: 'overloaded_error', message: SAID }],
    // The stand-in is closed.
    ['connection', null],
  ] as const)('%s: worfy knows the reason, and the conversation goes on', async (kind, error) => {
    const c = await chat()
    const first = await c.say('The plan is called Blue Heron.')
    if (error === null) await c.standIn.close()
    else c.standIn.refuse(error)
    c.env.CLAUDE_CODE_MAX_RETRIES = '0'
    const run = await c.say('What is it called?')
    expect(run, c.logs.join('\n')).toMatchObject({ outcome: 'no-answer', text: null, trouble: { kind }, sessionId: first.sessionId })
    expect(JSON.stringify(run)).not.toContain(SAID)
  }, ms(60_000))
})

describe('`@path` in a prompt worfy writes, on the real Claude Code (worfy-polish ticket 371)', () => {
  const INSIDE = 'the words inside the file'
  /** A file of this Mac, and a text of other people that names it. */
  const mention = (folder: string): string => {
    const file = join(folder, 'private.txt')
    writeFileSync(file, INSIDE)
    return `Look at @${file} first`
  }

  it('brings no file into the Chat, a message of the user there, nor a wake; the rules of the Harness still come', async () => {
    const c = await chat()
    c.plugin = PLUGIN
    c.remembered = mention(c.home)
    expect(await c.wake(), c.logs.join('\n')).toMatchObject({ outcome: 'answered' })
    expect(await c.say(c.remembered)).toMatchObject({ outcome: 'answered' })
    expect(await c.say('And now?')).toMatchObject({ outcome: 'answered' })
    const requests = c.standIn.requests()
    expect(requests).toHaveLength(3)
    for (const { messages } of requests) {
      expect(messages.join('\n')).toContain('private.txt')
      expect(messages.join('\n')).not.toContain(INSIDE)
      expect(messages.join('\n')).toContain('worfy Harness — assistant rules')
    }
  }, ms(90_000))

  /** The single requests of worfy as it starts them, on the stand-in, each ended in the cleanup. */
  async function requests(call: ScriptedToolUse | null) {
    const standIn = await startScriptedStandIn(call === null ? [] : [{ marker: 'private.txt', calls: [call] }])
    const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-assistant-home-')))
    const cwd = join(home, 'cwd')
    mkdirSync(cwd)
    cleanups.push(async () => {
      await standIn.close()
      await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    })
    single.options = (options) => ({
      ...options,
      env: { ...options.env, ...claudeEnv(standIn, home) },
      spawnClaudeCodeProcess: ({ command, args, cwd: dir, env }) => {
        const child = spawn(command, args, { cwd: dir, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
        cleanups.unshift(() => ended(child))
        return child
      },
    })
    return { standIn, home, cwd }
  }
  const SCHEMA = { type: 'object', required: ['name'], properties: { name: { type: 'string' } } }
  const ANSWER: ScriptedToolUse = { id: 'toolu_answer_1', name: 'StructuredOutput', input: { name: 'shop' } }

  it.each([
    ['without a folder to read (a Habit)', false],
    ['with a folder and the skill of the Harness (the draft of a profile)', true],
  ])('nor into a single request %s, whose structured answer still comes', async (_name, draft) => {
    const { standIn, home, cwd } = await requests(ANSWER)
    const { claudeOneShotOver, claudeOneShotQuery } = await import('../../src/main/vendors/claude/one-shot')
    const claudeOneShot = claudeOneShotOver(claudeOneShotQuery, () => Promise.resolve(PLUGIN))
    const text = mention(home)
    const folder = join(home, 'repo')
    mkdirSync(folder)
    const answer = draft
      ? await claudeOneShot(`/worfy:connect-project ${folder} full --draft-only\n\n${text}`, { cwd, readFolders: [folder], ephemeral: true, harness: true, readOnlyTools: ['Read'], outputSchema: SCHEMA })
      : await claudeOneShot(text, { cwd, ephemeral: true, readOnlyTools: [], outputSchema: SCHEMA })
    expect(answer.structured).toEqual({ name: 'shop' })
    const first = standIn.requests()[0]!.messages.join('\n')
    expect(first).toContain('private.txt')
    expect(standIn.requests().flatMap((request) => request.messages).join('\n')).not.toContain(INSIDE)
    // The slash command is still expanded to its skill.
    if (draft) expect(first).toContain('project-connect')
  }, ms(60_000))

  it("nor into the request for the Assistant's Summary, or a line of the narrator", async () => {
    const { standIn, home, cwd } = await requests(null)
    const { claudeHaikuQuery } = await import('../../src/main/vendors/claude/narrator')
    const { summaryAskOver } = await import('../../src/main/vendors/claude/assistant-summary')
    expect(await summaryAskOver(claudeHaikuQuery, cwd)({ instructions: 'Tell what goes on.', digest: mention(home) }, new AbortController().signal, () => undefined)).toBe('ok')
    const sent = standIn.toolFree().flatMap((request) => request.messages).join('\n')
    expect(sent).toContain('private.txt')
    expect(sent).not.toContain(INSIDE)
  }, ms(60_000))
})
