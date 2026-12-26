// Auto-approval All (worfy-polish ticket 497; ADR-0098, Amendment 2026-12-26): worfy says "yes" to every permission
// request of a Session of the Project, one with a person at it too. Here: the Session's gate alone, and Claude Code
// Sessions over the real registry and driver on the fake agent, with a script of the test's own that asks for a command,
// a write by a Subagent, a tool of an MCP server, a question and a plan. The run and the Journal are
// test/contract/auto-approve-claude.test.ts, Codex auto-approve-codex.test.ts, a scheduled run's push
// schedule-claude-push.test.ts, a proposal for the Profile profile-propose-session.test.ts, the setting
// auto-approve-setting.test.ts.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeQueryFactory, type FakeCall } from '../../src/main/agent/fake-query'
import { PermissionGate, UNKNOWN_AGENT } from '../../src/main/agent/permissions'
import { SessionRegistry, type Session } from '../../src/main/agent/session'
import type { SessionLaunch } from '../../src/main/agent/session-settings'
import { DENIED_MESSAGE, UNATTENDED_DENIED_MESSAGE } from '../../src/main/vendors/claude/session'
import type { PermissionAsk } from '../../src/main/vendors/session'
import { APPROVE_ALL_RULE } from '../../src/shared/agent/auto-approval'
import type { AgentEvent } from '../../src/shared/agent/events'
import { DEFAULT_SETTINGS } from '../../src/shared/agent/settings'
import { CANVAS_TOOL_NAMES } from '../../src/shared/canvas/tools'
import { CARD_OPS } from '../../src/shared/cards/bridge'
import type { AutoApprovalMode } from '../../src/shared/settings/app-settings'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
}))

type EventOf<T extends AgentEvent['type']> = Extract<AgentEvent, { type: T }>
type PermissionCall = Extract<FakeCall, { kind: 'permission' }>

const WAIT = { timeout: ms(5000) }
const QUESTION = 'Which database should the cache use?'
const BASH = { command: 'rm -rf build', description: 'Remove the build folder' }
const ISSUE = { title: 'argument-value' }
const PLAN = { plan: 'Rewrite everything.' }

let scratch: string
let registries: SessionRegistry[]

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-approve-all-')))
  registries = []
})

afterEach(() => {
  for (const registry of registries) registry.closeAll()
  removeTestTree(scratch)
})

/** The calls of the script, in order: the last two ask the person to decide, not to permit. */
const write = () => ({ file_path: join(scratch, 'outside.txt'), content: 'x' })
const CALLS = (): { toolName: string; toolUseId: string; input: object; agentID?: string }[] => [
  { toolName: 'Bash', toolUseId: 'toolu_bash', input: BASH },
  { toolName: 'Write', toolUseId: 'toolu_write', input: write(), agentID: 'agent-1' },
  { toolName: 'mcp__github__create_issue', toolUseId: 'toolu_mcp', input: ISSUE },
  {
    toolName: 'AskUserQuestion',
    toolUseId: 'toolu_question',
    input: { questions: [{ question: QUESTION, header: 'Database', multiSelect: false, options: [{ label: 'Postgres', description: 'A server' }, { label: 'SQLite', description: 'A file' }] }] },
  },
  { toolName: 'ExitPlanMode', toolUseId: 'toolu_plan', input: PLAN },
]

/** The scripts folder of a turn that makes `calls`, each asked in Bypass permissions too, as Claude Code does for some. */
function scripts(calls = CALLS()): string {
  const dir = join(scratch, 'scripts')
  mkdirSync(dir, { recursive: true })
  const lines = [
    { fake: 'wait_message' },
    { type: 'system', subtype: 'init', cwd: '{{cwd}}', session_id: '{{session}}', tools: ['Bash'], mcp_servers: [], model: 'claude-haiku-4-5-20251001', permissionMode: 'default', slash_commands: [], apiKeySource: 'none', claude_code_version: '2.1.289', uuid: '00000000-0000-4000-8000-000000000001' },
    ...calls.map((call) => ({ fake: 'permission', bypassImmune: true, ...call })),
    { type: 'result', subtype: 'success', is_error: false, result: 'Done', total_cost_usd: 0.001, duration_ms: 10, duration_api_ms: 5, num_turns: 1, usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, modelUsage: {}, permission_denials: [], terminal_reason: 'completed', stop_reason: 'end_turn', session_id: '{{session}}', uuid: '00000000-0000-4000-8000-000000000002' },
  ]
  writeFileSync(join(dir, 'approve-all.jsonl'), `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`)
  return dir
}

/** A Session of the Project in Bypass permissions, its message sent; `mode` answers for the folder of the Project alone. */
async function started(mode: () => AutoApprovalMode, options: { calls?: ReturnType<typeof CALLS>; launch?: SessionLaunch } = {}) {
  const calls: FakeCall[] = []
  const factory = fakeQueryFactory({ scriptsDir: scripts(options.calls), script: 'approve-all', record: (call) => calls.push(call) })
  const registry = new SessionRegistry(factory, undefined, undefined, {}, null, null, null, (cwd) => cwd === scratch && mode() === 'all')
  registries.push(registry)
  const events: AgentEvent[] = []
  const session: Session = registry.start(scratch, undefined, (_id, event) => events.push(event), DEFAULT_SETTINGS, options.launch)
  await vi.waitFor(() => expect(session.state).toBe('idle'), WAIT)
  session.send('Build it.')
  const ofType = <T extends AgentEvent['type']>(type: T) => events.filter((event): event is EventOf<T> => event.type === type)
  const answers = () => calls.filter((call): call is PermissionCall => call.kind === 'permission').map((call) => [call.toolName, call.result] as const)
  return { registry, session, events, ofType, answers }
}

const line = (tool: string, toolUseId: string, more: object = {}) => ({ type: 'auto_approval', mode: 'all', outcome: 'allow', rule: APPROVE_ALL_RULE, tool, command: null, targets: [], toolUseId, ...more })
const untimed = (events: readonly AgentEvent[]) => events.map((event) => ({ ...event, at: undefined }))

describe('a Session with a person, Claude Code', () => {
  it("lets every permission request through with no card, a Subagent's and an MCP tool's too, each told by its call; the question and the plan wait for the person", async () => {
    const h = await started(() => 'all')
    await vi.waitFor(() => expect(h.ofType('question_request')).toHaveLength(1), WAIT)
    // Exactly this one call: no `updatedPermissions` beside the "yes".
    expect(h.answers()).toEqual([
      ['Bash', { behavior: 'allow', updatedInput: BASH }],
      ['Write', { behavior: 'allow', updatedInput: write() }],
      ['mcp__github__create_issue', { behavior: 'allow', updatedInput: ISSUE }],
    ])
    expect(h.ofType('permission_request')).toEqual([])
    expect(untimed(h.ofType('auto_approval'))).toEqual([
      line('Bash', 'toolu_bash', { command: BASH.command }),
      line('Write', 'toolu_write', { targets: [write().file_path], agent: 'agent-1' }),
      // No argument of an MCP tool.
      line('mcp__github__create_issue', 'toolu_mcp'),
    ])

    const question = h.ofType('question_request')[0]!
    expect(h.session.answerQuestion(question.requestId, [{ selected: ['SQLite'], other: null }])).toBe(true)
    await vi.waitFor(() => expect(h.ofType('permission_request')).toHaveLength(1), WAIT)
    const plan = h.ofType('permission_request')[0]!
    expect(plan.toolName).toBe('ExitPlanMode')
    expect(h.session.answerPermission(plan.requestId, 'deny')).toBe(true)
    await vi.waitFor(() => expect(h.ofType('result')).toHaveLength(1), WAIT)
    expect(h.answers()[4]).toEqual(['ExitPlanMode', { behavior: 'deny', message: DENIED_MESSAGE }])
    expect(h.ofType('auto_approval')).toHaveLength(3)
  })

  it('reads the mode at each request, and a mode that cannot be read is Off; the "Always allow" list learns nothing of All', async () => {
    const mode = { value: 'all' as AutoApprovalMode | null }
    const bash = (n: number) => ({ toolName: 'Bash', toolUseId: `toolu_${n}`, input: BASH })
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const h = await started(
        () => {
          if (mode.value === null) throw new Error('the setting cannot be read')
          return mode.value
        },
        { calls: [bash(1), { toolName: 'ExitPlanMode', toolUseId: 'toolu_plan', input: PLAN }, bash(2), bash(3), bash(4)] },
      )
      const cards = h.ofType.bind(null, 'permission_request')
      await vi.waitFor(() => expect(cards()).toHaveLength(1), WAIT)
      // The same command as the one All let through asks again in each other mode.
      for (const [n, next] of (['on', 'shadow', null] as const).entries()) {
        mode.value = next
        h.session.answerPermission((cards() as EventOf<'permission_request'>[])[n]!.requestId, 'allow')
        await vi.waitFor(() => expect(cards()).toHaveLength(n + 2), WAIT)
        expect(cards()[n + 1]).toMatchObject({ toolName: 'Bash', toolUseId: `toolu_${n + 2}` })
      }
      expect(h.ofType('auto_approval').map((event) => event.toolUseId)).toEqual(['toolu_1'])
      expect(warned).toHaveBeenCalledWith(expect.stringContaining('could not read the Auto-approval mode'), expect.any(Error))
    } finally {
      warned.mockRestore()
    }
  })

  it('turned on while cards are open: approveOpen says yes to the permission and leaves the question and the plan', async () => {
    const mode = { value: 'off' as AutoApprovalMode }
    const h = await started(() => mode.value, { calls: [CALLS()[0]!, CALLS()[3]!, CALLS()[4]!] })
    await vi.waitFor(() => expect(h.ofType('permission_request')).toHaveLength(1), WAIT)
    // Another mode answers nothing.
    mode.value = 'on'
    h.registry.approveOpen()
    expect(h.session.openRequests()).toHaveLength(1)
    mode.value = 'all'
    h.registry.approveOpen()
    await vi.waitFor(() => expect(h.ofType('question_request')).toHaveLength(1), WAIT)
    expect(h.answers()).toEqual([['Bash', { behavior: 'allow', updatedInput: BASH }]])
    expect(h.ofType('permission_resolved')).toEqual([expect.objectContaining({ decision: 'allow' })])
    expect(untimed(h.ofType('auto_approval'))).toEqual([line('Bash', 'toolu_bash', { command: BASH.command })])

    h.registry.approveOpen()
    expect(h.session.openRequests()).toHaveLength(1)
    h.session.answerQuestion(h.ofType('question_request')[0]!.requestId, [{ selected: ['SQLite'], other: null }])
    await vi.waitFor(() => expect(h.ofType('permission_request')).toHaveLength(2), WAIT)
    h.registry.approveOpen()
    expect(h.session.openRequests()).toHaveLength(1)
  })
})

describe('an unattended Session, Claude Code', () => {
  /** A policy that hard-denies all it is asked, or answers `outcome`. */
  function launch(mode: () => AutoApprovalMode, outcome: 'hard-deny' | 'park' = 'hard-deny') {
    const judged: string[] = []
    const approval: NonNullable<SessionLaunch['approval']> = {
      mode,
      environment: () => ({}),
      judge: (request) => {
        judged.push(request.tool)
        return Promise.resolve({ outcome, rule: 'hard:test', hint: 'No.', targets: [] })
      },
    }
    return { judged, launch: { unattended: true, approval } satisfies SessionLaunch }
  }

  it("does not ask the policy, whose hard deny does not act; a question and a plan go to it, as in On", async () => {
    const all = launch(() => 'all')
    const h = await started(() => 'off', { launch: all.launch })
    await vi.waitFor(() => expect(h.ofType('result')).toHaveLength(1), WAIT)
    const results = h.answers().map(([tool, result]) => [tool, result.behavior])
    expect(results).toEqual([
      ['Bash', 'allow'],
      ['Write', 'allow'],
      ['mcp__github__create_issue', 'allow'],
      ['AskUserQuestion', 'deny'],
      ['ExitPlanMode', 'deny'],
    ])
    expect(all.judged).toEqual(['AskUserQuestion', 'ExitPlanMode'])
    expect(h.ofType('auto_approval').map((event) => [event.tool, event.outcome])).toEqual([
      ['Bash', 'allow'],
      ['Write', 'allow'],
      ['mcp__github__create_issue', 'allow'],
      ['AskUserQuestion', 'hard-deny'],
      ['ExitPlanMode', 'hard-deny'],
    ])

    // The same two answers as in On.
    const on = launch(() => 'on')
    const before = await started(() => 'off', { launch: on.launch })
    await vi.waitFor(() => expect(before.ofType('result')).toHaveLength(1), WAIT)
    expect(h.answers().slice(3)).toEqual(before.answers().slice(3))
    expect(before.answers().slice(0, 3).map(([, result]) => result.behavior)).toEqual(['deny', 'deny', 'deny'])
  })

  it('turned on while the policy of On parks: the command gets its yes, a parked plan stays with the owner', async () => {
    const mode = { value: 'on' as AutoApprovalMode }
    const parking = launch(() => mode.value, 'park')
    const h = await started(() => 'off', { launch: parking.launch, calls: [CALLS()[0]!, CALLS()[4]!] })
    const cards = () => h.ofType('permission_request')
    await vi.waitFor(() => expect(cards()).toHaveLength(1), WAIT)
    mode.value = 'all'
    h.registry.approveOpen()
    await vi.waitFor(() => expect(cards()).toHaveLength(2), WAIT)
    expect(h.answers().map(([tool, result]) => [tool, result.behavior])).toEqual([['Bash', 'allow']])
    h.registry.approveOpen()
    expect(h.session.openRequests()).toHaveLength(1)
    expect(cards()[1]).toMatchObject({ toolName: 'ExitPlanMode', parked: { rule: 'hard:test' } })
    h.session.answerPermission(cards()[1]!.requestId, 'deny')
    await vi.waitFor(() => expect(h.ofType('result')).toHaveLength(1), WAIT)
    expect(h.answers()[1]![1].behavior).toBe('deny')
  })

  it('a run whose policy could not start still gets the yes: the mode of the Project is read, not that of the run', async () => {
    const off = launch(() => 'off')
    const h = await started(() => 'all', { launch: off.launch })
    await vi.waitFor(() => expect(h.ofType('result')).toHaveLength(1), WAIT)
    const answers = h.answers()
    expect(answers.slice(0, 3).map(([, result]) => result.behavior)).toEqual(['allow', 'allow', 'allow'])
    expect(answers.slice(3).every(([, result]) => result.behavior === 'deny' && result.message.startsWith(UNATTENDED_DENIED_MESSAGE))).toBe(true)
  })
})

describe('the gate (PermissionGate.approveAll)', () => {
  const request = (more: Partial<PermissionAsk> = {}): PermissionAsk => ({
    subject: 'Tool',
    toolName: 'Tool',
    toolUseId: null,
    input: {},
    title: null,
    description: null,
    blockedPath: null,
    suggestions: [],
    options: [
      { id: 'session', label: 'For this Session', kind: 'allow_always' },
      { id: 'once', label: 'Accept', kind: 'allow' },
      { id: 'no', label: 'Decline', kind: 'deny' },
    ],
    signal: new AbortController().signal,
    ...more,
  })
  const gate = (all: () => boolean) => {
    const events: AgentEvent[] = []
    return { events, gate: new PermissionGate((event) => events.push(event), () => undefined, undefined, all) }
  }

  it('answers with the option for this one call, never the one for the Session, and goes before the "Always allow" list', async () => {
    const mode = { all: false }
    const h = gate(() => mode.all)
    const first = h.gate.ask(request())
    h.gate.answer((h.events[0] as EventOf<'permission_request'>).requestId, 'session')
    expect(await first).toBe('session')
    expect(h.gate.alwaysAllowed()).toEqual(['Tool'])
    mode.all = true
    expect(await h.gate.ask(request())).toBe('once')
    expect(await h.gate.ask(request({ subject: 'Other', toolName: 'Other' }))).toBe('once')
    expect(h.gate.alwaysAllowed()).toEqual(['Tool'])
    expect(h.gate.pending).toBe(0)
  })

  it('leaves a choice, a request without a one-time yes and one withdrawn already', () => {
    const h = gate(() => true)
    const withdrawn = new AbortController()
    withdrawn.abort()
    expect(h.gate.approveAll(request({ choice: true }))).toBeNull()
    expect(h.gate.approveAll(request({ options: [{ id: 'no', label: 'Decline', kind: 'deny' }] }))).toBeNull()
    expect(h.gate.approveAll(request({ signal: withdrawn.signal }))).toBeNull()
    expect(h.events).toEqual([])
  })

  it('tells the command and the files of a call, never the arguments of an MCP tool', () => {
    const h = gate(() => true)
    h.gate.approveAll(request({ toolName: 'Bash', input: { command: 'ls' } }))
    h.gate.approveAll(request({ toolName: 'mcp__notes__run', input: { command: 'the text of a note', changes: [{ path: 'a.txt' }] } }))
    expect(h.events.map((event) => event.type === 'auto_approval' && [event.tool, event.command, event.targets])).toEqual([
      ['Bash', 'ls', []],
      ['mcp__notes__run', null, []],
    ])
  })

  it('names the Subagent and the call when they are known, and a write of a Product Session outside its folder', () => {
    const h = gate(() => true)
    const productWrite = { path: '/work/site/index.html', folder: '/work/site' }
    h.gate.approveAll(request({ agent: 'agent-1', toolUseId: 'toolu_1', productWrite }))
    h.gate.approveAll(request({ agent: UNKNOWN_AGENT, toolUseId: '' }))
    h.gate.approveAll(request({ agent: null }))
    const plain = { type: 'auto_approval', mode: 'all', outcome: 'allow', rule: APPROVE_ALL_RULE, tool: 'Tool', targets: [], command: null }
    expect(h.events).toEqual([{ ...plain, agent: 'agent-1', toolUseId: 'toolu_1', productWrite }, plain, plain])
  })

  it('answers what was parked under another mode, once All is on', async () => {
    const mode = { all: false }
    const h = gate(() => mode.all)
    const parked = h.gate.ask(request({ parked: { rule: 'outside-roots', targets: [] } }))
    const plan = h.gate.ask(request({ choice: true, parked: { rule: 'unknown-tool', targets: [] } }))
    mode.all = true
    h.gate.approveOpen()
    expect(await parked).toBe('once')
    expect(h.gate.parked).toBe(1)
    h.gate.cancelAll()
    expect(await plan).toBeNull()
  })
})

// The point of the ticket is that the person takes the responsibility: no agent may take it for them.
describe('an agent cannot turn All on', () => {
  const ROOT = join(import.meta.dirname, '..', '..')
  const files = (dir: string): string[] =>
    readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' })
      .map((name) => join(dir, name).replaceAll('\\', '/'))
      .filter((name) => /\.(ts|tsx|mjs|js)$/u.test(name) && !name.endsWith('.d.ts'))
  const naming = (dir: string, pattern: RegExp): string[] => files(dir).filter((file) => pattern.test(readFileSync(join(ROOT, file), 'utf8')))

  it('one handler writes the mode, the window reaches it by its channel, and no tool of worfy and no Card names either', () => {
    expect(naming('src/main', /setAutoApproval\(/u).sort()).toEqual(['src/main/ipc/auto-approve.ts', 'src/main/settings/store.ts'])
    expect(naming('src/main', /autoApprovalSet\b/u).sort()).toEqual(['src/main/ipc/auto-approve.ts', 'src/main/ipc/linked.ts'])
    expect(naming('src/renderer', /autoApproval\.set'/u)).toEqual(['src/renderer/session/modes/auto-approval.ts'])
    expect(naming('src/main/mcp', /auto-?approval/iu)).toEqual([])
    expect(naming('src/card-runtime', /auto-?approval/iu)).toEqual([])
    expect([...CARD_OPS, ...CANVAS_TOOL_NAMES].filter((name) => /approv|mode|setting/iu.test(name))).toEqual([])
  })

  it('no field of the Profile and no script of the Harness knows the mode', () => {
    const texts = ['harness/bin', 'harness/profiles'].flatMap((dir) =>
      readdirSync(join(ROOT, dir), { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name)),
    )
    expect(texts.length).toBeGreaterThan(5)
    expect(texts.filter((file) => /auto[_-]?approval/iu.test(readFileSync(file, 'utf8')))).toEqual([])
  })
})
