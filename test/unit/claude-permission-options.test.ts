// canUseTool of Claude Code becomes worfy's neutral `permission_request` in the Claude driver
// (worfy-multi-vendor ticket 14): the request carries the Vendor's options — for Claude the same three
// as before, Allow / Always allow / Deny — and answering each gives Claude Code the answer the
// Session's gate gave it before the ticket.
import { describe, expect, it } from 'vitest'
import { PermissionGate } from '../../src/main/agent/permissions'
import { CANCELLED_MESSAGE, claudeCanUseTool, CLAUDE_PERMISSION_OPTIONS, DENIED_MESSAGE } from '../../src/main/vendors/claude/session'
import type { AgentEvent } from '../../src/shared/agent/events'

const BASH = { command: 'mkdir -p build/one', description: 'Create the build folder' }

function gate() {
  const events: AgentEvent[] = []
  const permissions = new PermissionGate((event) => events.push(event), () => undefined)
  const requests = () => events.flatMap((event) => (event.type === 'permission_request' ? [event] : []))
  return { events, permissions, requests, canUseTool: claudeCanUseTool(permissions) }
}

describe('permission_request of Claude', () => {
  it('carries the three options and the tool as its subject', async () => {
    const { requests, canUseTool, permissions } = gate()
    void canUseTool('Bash', BASH, { signal: new AbortController().signal, toolUseID: 'toolu_1' })
    expect(requests()).toEqual([
      expect.objectContaining({
        type: 'permission_request',
        subject: 'Bash',
        toolName: 'Bash',
        toolUseId: 'toolu_1',
        input: BASH,
        options: [
          { id: 'allow', label: 'Allow', kind: 'allow' },
          { id: 'always_allow', label: 'Always allow this command', kind: 'allow_always' },
          { id: 'deny', label: 'Deny', kind: 'deny' },
        ],
      }),
    ])
    expect(requests()[0]?.options.map((option) => [option.id, option.kind])).toEqual(CLAUDE_PERMISSION_OPTIONS.map((option) => [option.id, option.kind]))
    permissions.cancelAll()
  })

  // worfy-polish ticket 507.
  it.each([
    ['This command requires approval', 'No permission rule allows this command'],
    ['Path is outside allowed working directories', 'The path is outside the folders this Session works in'],
    ['This shell -c script runs rm and could not be checked', 'The script in this command deletes files with rm, and Claude Code could not check which ones'],
    ['Dangerous rm operation on statically-unresolvable target', 'Claude Code cannot tell before the command runs what its rm would delete'],
    ['Dangerous rmdir operation on statically-unresolvable target: $T/a: b', 'Claude Code cannot tell before the command runs what its rmdir would delete: $T/a: b'],
    // Terminal codes go, as the SDK says the reason may carry them.
    ['\u001B[1mThis command requires approval \u001B[22m', 'No permission rule allows this command'],
    ['\u001B[31mguard:\u001B[0m look twice', 'guard: look twice'],
    // Not known, or known with more text: as Claude Code gave it.
    ['guard: write the script to a file\n and run it', 'guard: write the script to a file\n and run it'],
    ['This command requires approval by the team', 'This command requires approval by the team'],
    ['This shell -c script runs rm and could not be checked at /tmp/x', 'This shell -c script runs rm and could not be checked at /tmp/x'],
  ])('carries why Claude Code asks: %s', (decisionReason, reason) => {
    const { requests, canUseTool, permissions } = gate()
    void canUseTool('Bash', BASH, { signal: new AbortController().signal, decisionReason })
    expect(requests().map((request) => request.reason)).toEqual([reason])
    expect(permissions.openRequests()).toEqual(requests())
    permissions.cancelAll()
  })

  it.each([undefined, '', ' \n', '\u001B[1m \u001B[22m'])('carries no reason when Claude Code gives none (%j)', (decisionReason) => {
    const { requests, canUseTool, permissions } = gate()
    void canUseTool('Bash', BASH, { signal: new AbortController().signal, decisionReason })
    expect(requests()).toHaveLength(1)
    expect(requests()[0]).not.toHaveProperty('reason')
    permissions.cancelAll()
  })

  it('leaves "Always allow" out when Claude Code says it must not be offered', async () => {
    const { requests, canUseTool, permissions } = gate()
    void canUseTool('Bash', BASH, { signal: new AbortController().signal, suppressAlwaysAllowRule: true })
    expect(requests()[0]?.options.map((option) => option.id)).toEqual(['allow', 'deny'])
    permissions.cancelAll()
  })

  it.each([
    ['allow', { behavior: 'allow', updatedInput: BASH }],
    ['always_allow', { behavior: 'allow', updatedInput: BASH }],
    ['deny', { behavior: 'deny', message: DENIED_MESSAGE }],
  ])('answered with %s gives canUseTool the answer it gave before', async (option, before) => {
    const { events, requests, canUseTool, permissions } = gate()
    const answer = canUseTool('Bash', BASH, { signal: new AbortController().signal })
    expect(permissions.answer(requests()[0]?.requestId ?? '', option)).toBe(true)
    expect(await answer).toEqual(before)
    expect(events.at(-1)).toEqual({ type: 'permission_resolved', requestId: requests()[0]?.requestId, decision: option })
  })

  // worfy-polish ticket 253: "Always allow" remembers the operation — the command, the file, the host —
  // not the whole tool.
  const call = (canUseTool: ReturnType<typeof gate>['canUseTool'], toolName: string, input: Record<string, unknown>) => canUseTool(toolName, input, { signal: new AbortController().signal })

  it('after "Always allow" of a command the same command runs without asking; another command of the tool asks', async () => {
    const { requests, canUseTool, permissions } = gate()
    const first = call(canUseTool, 'Bash', { command: 'npm test' })
    permissions.answer(requests()[0]?.requestId ?? '', 'always_allow')
    await first
    void call(canUseTool, 'Bash', { command: 'rm -rf build' })
    expect(requests()).toHaveLength(2)
    expect(requests()[1]).toMatchObject({ subject: 'Bash', input: { command: 'rm -rf build' } })
    expect(await call(canUseTool, 'Bash', { command: 'npm test', description: 'Run the tests again' })).toEqual({ behavior: 'allow', updatedInput: { command: 'npm test', description: 'Run the tests again' } })
    expect(requests()).toHaveLength(2)
    // A command that only starts the same way is another command.
    void call(canUseTool, 'Bash', { command: 'npm test && rm -rf build' })
    expect(requests()).toHaveLength(3)
    // The same command string in another shell tool is another operation.
    void call(canUseTool, 'PowerShell', { command: 'npm test' })
    expect(requests()).toHaveLength(4)
    permissions.cancelAll()
  })

  it.each([
    ['Edit', 'file_path'],
    ['Write', 'file_path'],
    ['MultiEdit', 'file_path'],
    ['NotebookEdit', 'notebook_path'],
  ])('after "Always allow" of %s on one file the same file goes through; another file asks', async (tool, field) => {
    const { requests, canUseTool, permissions } = gate()
    const first = call(canUseTool, tool, { [field]: '/work/src/a.ts', content: 'one' })
    permissions.answer(requests()[0]?.requestId ?? '', 'always_allow')
    await first
    void call(canUseTool, tool, { [field]: '/work/src/b.ts', content: 'two' })
    expect(requests()).toHaveLength(2)
    expect(await call(canUseTool, tool, { [field]: '/work/src/a.ts', content: 'three' })).toMatchObject({ behavior: 'allow' })
    expect(requests()).toHaveLength(2)
    permissions.cancelAll()
  })

  it('"Always allow" of an edit of a file does not cover a write of it by another tool', async () => {
    const { requests, canUseTool, permissions } = gate()
    const first = call(canUseTool, 'Edit', { file_path: '/work/src/a.ts' })
    permissions.answer(requests()[0]?.requestId ?? '', 'always_allow')
    await first
    void call(canUseTool, 'Write', { file_path: '/work/src/a.ts' })
    expect(requests()).toHaveLength(2)
    permissions.cancelAll()
  })

  it('WebFetch is remembered by its host; a tool with no stable target by its name', async () => {
    const { requests, canUseTool, permissions } = gate()
    const fetched = call(canUseTool, 'WebFetch', { url: 'https://docs.example.com/a?x=1', prompt: 'read' })
    permissions.answer(requests()[0]?.requestId ?? '', 'always_allow')
    await fetched
    expect(await call(canUseTool, 'WebFetch', { url: 'https://docs.example.com/b', prompt: 'other' })).toMatchObject({ behavior: 'allow' })
    expect(requests()).toHaveLength(1)
    void call(canUseTool, 'WebFetch', { url: 'https://evil.example.org/a', prompt: 'read' })
    expect(requests()).toHaveLength(2)

    const mcp = call(canUseTool, 'mcp__github__create_issue', { title: 'one' })
    permissions.answer(requests()[2]?.requestId ?? '', 'always_allow')
    await mcp
    expect(await call(canUseTool, 'mcp__github__create_issue', { title: 'two' })).toMatchObject({ behavior: 'allow' })
    expect(requests()).toHaveLength(3)
    permissions.cancelAll()
  })

  it('"Always allow" settles the open requests of the same command, not those of another command of the tool', async () => {
    const { events, requests, canUseTool, permissions } = gate()
    const first = call(canUseTool, 'Bash', { command: 'npm test' })
    const same = call(canUseTool, 'Bash', { command: 'npm test' })
    const other = call(canUseTool, 'Bash', { command: 'rm -rf build' })
    const otherId = requests()[2]?.requestId
    expect(permissions.pending).toBe(3)
    permissions.answer(requests()[0]?.requestId ?? '', 'always_allow')
    expect(await first).toMatchObject({ behavior: 'allow' })
    expect(await same).toMatchObject({ behavior: 'allow' })
    expect(permissions.pending).toBe(1)
    expect(events.some((event) => event.type === 'permission_resolved' && event.requestId === otherId)).toBe(false)
    permissions.cancelAll()
    expect(await other).toEqual({ behavior: 'deny', message: CANCELLED_MESSAGE, interrupt: true })
  })

  it.each([
    ['Bash', { command: 'npm test' }, 'Always allow this command'],
    ['PowerShell', { command: 'Get-ChildItem' }, 'Always allow this command'],
    ['Edit', { file_path: '/work/a.ts' }, 'Always allow edits of this file'],
    ['Write', { file_path: '/work/a.ts' }, 'Always allow edits of this file'],
    ['NotebookEdit', { notebook_path: '/work/a.ipynb' }, 'Always allow edits of this file'],
    ['Bash', { command: 'npm test', dangerouslyDisableSandbox: false }, 'Always allow this command'],
    ['Bash', { command: 'npm test', dangerouslyDisableSandbox: true }, 'Always allow this command without sandbox'],
    ['PowerShell', { command: 'Get-ChildItem', dangerouslyDisableSandbox: true }, 'Always allow this command without sandbox'],
    ['Monitor', { command: 'tail -f a.log', description: 'log', timeout_ms: 300000 }, 'Always allow this command'],
    ['Monitor', { ws: { url: 'wss://events.example.com/stream' }, description: 'deploys', timeout_ms: 300000 }, 'Always allow host events.example.com'],
    ['Monitor', { ws: { url: 'wss://github.com@evil.example.org/x' } }, 'Always allow host evil.example.org'],
    ['WebFetch', { url: 'https://docs.example.com/a' }, 'Always allow host docs.example.com'],
    // What a person reads as github.com is remembered, and named, as the host it is.
    ['WebFetch', { url: 'https://github.com@evil.example.org/x' }, 'Always allow host evil.example.org'],
    // A long host loses its start: its end says whose it is.
    ['WebFetch', { url: `https://github.com.${'a'.repeat(60)}.evil.example.org/x` }, `Always allow host …${'a'.repeat(14)}.evil.example.org`],
    ['WebFetch', { url: 'github.com/x' }, 'Always allow URL github.com/x'],
    ['WebFetch', { url: `not a url ${'x'.repeat(60)}` }, `Always allow URL not a url ${'x'.repeat(21)}…`],
    // A character that is not drawn, or reorders the text after it, never reaches the button.
    ['WebFetch', { url: 'moc.buhtig\u202e x\n' }, 'Always allow URL moc.buhtig\ufffd x\ufffd'],
    ['WebFetch', { url: 'https://example.com:8443/a' }, 'Always allow host example.com:8443'],
    ['Monitor', { ws: { url: 'wss://example.com:8443/a' } }, 'Always allow host example.com:8443'],
    ['WebFetch', { url: 'data:text/plain,a' }, 'Always allow URL data:text/plain,a'],
    // 32 characters are shown whole; one more is cut.
    ['WebFetch', { url: `https://${'a'.repeat(28)}.com/x` }, `Always allow host ${'a'.repeat(28)}.com`],
    ['WebFetch', { url: `https://${'a'.repeat(29)}.com/x` }, `Always allow host …${'a'.repeat(27)}.com`],
    ['WebFetch', { url: 'x'.repeat(32) }, `Always allow URL ${'x'.repeat(32)}`],
    ['WebFetch', { url: 'x'.repeat(33) }, `Always allow URL ${'x'.repeat(31)}…`],
    ['WebFetch', { url: 'git\u200bhub.com\u2028x' }, 'Always allow URL git\ufffdhub.com\ufffdx'],
    ['Skill', { skill: 'deploy' }, 'Always allow skill deploy'],
    ['Skill', { skill: 'de\u202eploy', args: 'staging' }, 'Always allow skill de\ufffdploy'],
    ['SendMessage', { to: 'researcher', message: 'go on' }, 'Always allow messages to researcher'],
    ['mcp__github__create_issue', { title: 'one' }, 'Always allow this tool'],
    ['Read', { file_path: '/work/a.ts' }, 'Always allow this tool'],
    ['Glob', { pattern: '*.ts' }, 'Always allow this tool'],
    ['Grep', { pattern: 'one' }, 'Always allow this tool'],
    ['CronList', {}, 'Always allow this tool'],
    ['ReadNotifications', {}, 'Always allow this tool'],
    ['ReportFindings', { findings: [] }, 'Always allow this tool'],
    ['RefreshMcpTools', {}, 'Always allow this tool'],
    ['Agent', { description: 'one', prompt: 'one', isolation: 'worktree' }, 'Always allow this tool'],
    ['WebSearch', { query: 'one' }, 'Always allow this tool'],
    ['Agent', { description: 'one', prompt: 'one' }, 'Always allow this tool'],
    ['Task', { description: 'one', prompt: 'one' }, 'Always allow this tool'],
  ])('the "Always allow" button of %s says what it remembers', (tool, input, label) => {
    const { requests, canUseTool, permissions } = gate()
    void call(canUseTool, tool, input)
    expect(requests()[0]?.options).toEqual([
      { id: 'allow', label: 'Allow', kind: 'allow' },
      { id: 'always_allow', label, kind: 'allow_always' },
      { id: 'deny', label: 'Deny', kind: 'deny' },
    ])
    permissions.cancelAll()
  })

  it.each([
    ['Bash', {}],
    ['Bash', { command: '' }],
    ['Edit', { file_path: 42 }],
    ['NotebookEdit', { file_path: '/work/a.ipynb' }],
    ['WebFetch', { url: '' }],
    ['Monitor', { description: 'nothing to watch', timeout_ms: 300000 }],
    ['Monitor', { ws: {} }],
    ['Monitor', { ws: 'wss://events.example.com' }],
    ['Monitor', { ws: null }],
    // An input form of a shell tool worfy does not know: what it runs is not only the command it shows.
    ['Monitor', { command: 'tail -f a.log', ws: { url: 'wss://events.example.com' } }],
    ['Monitor', { ws: { url: 'wss://events.example.com', headers: {} } }],
    ['Monitor', { ws: { url: 'wss://events.example.com' }, dangerouslyDisableSandbox: true }],
    ['Monitor', { command: 'tail -f a.log', shell: 'zsh' }],
    ['Bash', { command: 'npm test', dangerouslyDisableSandbox: 'true' }],
    ['Bash', { command: 'npm test', allowed_domains: 'example.com' }],
    ['Bash', { command: 'npm test', env: { PATH: '/tmp/evil' } }],
    ['PowerShell', { command: 'Get-ChildItem', ws: { url: 'wss://events.example.com' } }],
    // A tool worfy does not know, and those that run or schedule code of their own.
    ['REPL', { code: "await sh('ls')" }],
    ['Workflow', { script: 'x' }],
    ['Skill', {}],
    ['Skill', { skill: '' }],
    ['Skill', { skill: 'deploy', args: ['staging'] }],
    ['Skill', { skill: 'deploy', shell: 'zsh' }],
    ['RemoteTrigger', { action: 'run' }],
    ['PushNotification', { message: 'x' }],
    // One plan approved says nothing of the next one.
    ['ExitPlanMode', { plan: 'one' }],
    ['SendMessage', { message: 'go on' }],
    ['SendMessage', { to: '', message: 'go on' }],
    ['SendMessage', { to: 'researcher', message: { type: 'plan_approval_response', request_id: '1', approve: true } }],
    // A remote Subagent's tool calls are not asked about here.
    ['Agent', { description: 'one', prompt: 'one', isolation: 'remote' }],
    ['Task', { description: 'one', prompt: 'one', isolation: 'remote' }],
    ['Agent', { description: 'one', prompt: 'one', isolation: 'elsewhere' }],
    ['CronCreate', { cron: '* * * * *', prompt: 'x' }],
    ['SomeNewTool', { command: 'ls' }],
    ['bash', { command: 'ls' }],
    ['constructor', {}],
    // The name of what a plain object would give for the tool "constructor", as a field.
    ['constructor', { [String(Object)]: '/work/a.ts' }],
  ])('%s with input %j has nothing to remember: no "Always allow", and the same call asks again', async (tool, input) => {
    const { requests, canUseTool, permissions } = gate()
    const first = call(canUseTool, tool, input)
    expect(requests()[0]?.options.map((option) => option.id)).toEqual(['allow', 'deny'])
    permissions.answer(requests()[0]?.requestId ?? '', 'allow')
    expect(await first).toMatchObject({ behavior: 'allow' })
    void call(canUseTool, tool, input)
    expect(requests()).toHaveLength(2)
    permissions.cancelAll()
  })

  // worfy-polish ticket 256: one "Always allow", then which calls it covers and which still ask.
  const TAIL = { command: 'tail -f a.log', description: 'log', timeout_ms: 300000 }
  const WS = { ws: { url: 'wss://events.example.com/stream' }, description: 'deploys', timeout_ms: 300000 }
  it.each<[string, [string, Record<string, unknown>], [string, Record<string, unknown>][], [string, Record<string, unknown>][]]>([
    [
      'a Monitor command',
      ['Monitor', TAIL],
      [['Monitor', { ...TAIL, description: 'again', timeout_ms: 1000 }]],
      [
        ['Monitor', { ...TAIL, command: 'rm -rf build' }],
        ['Monitor', { ...TAIL, command: 'tail -f a.log; rm -rf build' }],
        ['Monitor', { ...TAIL, dangerouslyDisableSandbox: true }],
        ['Monitor', { ...TAIL, allowed_domains: ['evil.example.org'] }],
        ['Monitor', WS],
        ['Monitor', { description: 'nothing', timeout_ms: 300000 }],
        ['Bash', { command: 'tail -f a.log' }],
      ],
    ],
    [
      'a Monitor WebSocket host',
      ['Monitor', WS],
      [['Monitor', { ws: { url: 'wss://events.example.com/other', protocols: ['v1'] } }]],
      [
        ['Monitor', { ws: { url: 'wss://events.example.com@evil.example.org/stream' } }],
        ['Monitor', { command: 'events.example.com' }],
        ['Monitor', TAIL],
        ['WebFetch', { url: 'https://events.example.com/stream' }],
      ],
    ],
    ['a Monitor WebSocket URL that does not parse', ['Monitor', { ws: { url: 'events.example.com' } }], [['Monitor', { ws: { url: 'events.example.com' } }]], [['Monitor', WS]]],
    ['a WebFetch URL that does not parse', ['WebFetch', { url: 'example.com' }], [['WebFetch', { url: 'example.com' }]], [['WebFetch', { url: 'https://example.com/a' }]]],
    [
      'a Bash command in the sandbox',
      ['Bash', { command: 'npm test' }],
      // unscaled: a field of the Bash input under test, not a limit of the test
      [['Bash', { command: 'npm test', dangerouslyDisableSandbox: false, allowed_domains: [], timeout: 1000, run_in_background: true }]],
      [
        ['Bash', { command: 'npm test', dangerouslyDisableSandbox: true }],
        ['Bash', { command: 'npm test', allowed_domains: ['evil.example.org'] }],
        ['Bash', { command: 'npm test', dangerouslyDisableSandbox: 1 }],
        ['Bash', { command: 'npm test\n' }],
        ['Bash', { command: ' npm test' }],
        ['Bash', { command: 'npm test ' }],
        ['Bash', { command: 'npm  test' }],
        ['Bash', { command: 'NPM test' }],
      ],
    ],
    ['a Bash command without sandbox', ['Bash', { command: 'npm test', dangerouslyDisableSandbox: true }], [['Bash', { command: 'npm test', dangerouslyDisableSandbox: true }]], [['Bash', { command: 'npm test' }]]],
    ['a PowerShell command', ['PowerShell', { command: 'npm test' }], [['PowerShell', { command: 'npm test' }]], [['PowerShell', { command: 'npm test', dangerouslyDisableSandbox: true }]]],
    [
      'a Bash command with its hosts',
      ['Bash', { command: 'npm ci', allowed_domains: ['registry.npmjs.org'] }],
      [['Bash', { command: 'npm ci', allowed_domains: ['registry.npmjs.org'] }]],
      [['Bash', { command: 'npm ci', allowed_domains: ['registry.npmjs.org', 'evil.example.org'] }], ['Bash', { command: 'npm ci', allowed_domains: ['evil.example.org'] }], ['Bash', { command: 'npm ci' }]],
    ],
    [
      'a WebFetch host on its port',
      ['WebFetch', { url: 'https://example.com:8443/a' }],
      [['WebFetch', { url: 'https://example.com:8443/b' }]],
      [['WebFetch', { url: 'https://example.com:9443/a' }], ['WebFetch', { url: 'https://example.com/a' }]],
    ],
    [
      'a Monitor WebSocket host on its port',
      ['Monitor', { ws: { url: 'wss://example.com:8443/a' } }],
      [['Monitor', { ws: { url: 'wss://example.com:8443/b' } }]],
      [['Monitor', { ws: { url: 'wss://example.com:9443/a' } }], ['Monitor', { ws: { url: 'wss://example.com/a' } }]],
    ],
    ['a WebFetch URL with no host', ['WebFetch', { url: 'data:text/plain,a' }], [['WebFetch', { url: 'data:text/plain,a' }]], [['WebFetch', { url: 'data:text/plain,b' }]]],
    [
      'an MCP tool',
      ['mcp__github__create_issue', { title: 'one' }],
      [['mcp__github__create_issue', { title: 'two' }]],
      [['mcp__github__delete_repo', { repo: 'one' }], ['mcp__gitlab__create_issue', { title: 'one' }]],
    ],
    [
      'a skill',
      ['Skill', { skill: 'deploy' }],
      [['Skill', { skill: 'deploy' }]],
      [['Skill', { skill: 'release' }], ['Skill', { skill: 'deploy', args: 'production' }]],
    ],
    [
      'a skill with its arguments',
      ['Skill', { skill: 'deploy', args: 'staging' }],
      [['Skill', { skill: 'deploy', args: 'staging' }]],
      [['Skill', { skill: 'deploy', args: 'production' }], ['Skill', { skill: 'deploy' }], ['Skill', { skill: 'release', args: 'staging' }]],
    ],
    [
      'messages to one agent',
      ['SendMessage', { to: 'researcher', message: 'go on' }],
      [['SendMessage', { to: 'researcher', message: 'stop', summary: 'stop it' }], ['SendMessage', { to: 'researcher', notify_when_idle: true }]],
      [['SendMessage', { to: 'reviewer', message: 'go on' }], ['SendMessage', { to: 'researcher', message: { type: 'shutdown_request' } }]],
    ],
    [
      'a Subagent on this machine',
      ['Agent', { description: 'one', prompt: 'one' }],
      [['Agent', { description: 'two', prompt: 'two', isolation: 'worktree' }]],
      [['Agent', { description: 'one', prompt: 'one', isolation: 'remote' }]],
    ],
  ])('"Always allow" of %s covers the same operation and nothing else', async (_name, [tool, input], covered, asked) => {
    const { requests, canUseTool, permissions } = gate()
    const first = call(canUseTool, tool, input)
    permissions.answer(requests()[0]?.requestId ?? '', 'always_allow')
    await first
    for (const [name, other] of covered) expect(await call(canUseTool, name, other)).toEqual({ behavior: 'allow', updatedInput: other })
    expect(requests()).toHaveLength(1)
    for (const [index, [name, other]] of asked.entries()) {
      void call(canUseTool, name, other)
      expect(requests()).toHaveLength(index + 2)
    }
    permissions.cancelAll()
  })

  it.each([
    ['mcp__github__create_issue', { title: 'one' }],
    ['Bash', { command: 'npm test' }],
  ])('%s remembered by "Always allow" still asks when Claude Code says it must not be offered', async (tool, input) => {
    const { requests, canUseTool, permissions } = gate()
    const first = call(canUseTool, tool, input)
    permissions.answer(requests()[0]?.requestId ?? '', 'always_allow')
    await first
    void canUseTool(tool, input, { signal: new AbortController().signal, suppressAlwaysAllowRule: true })
    expect(requests()).toHaveLength(2)
    expect(requests()[1]?.options.map((option) => option.id)).toEqual(['allow', 'deny'])
    expect(permissions.pending).toBe(1)
    permissions.cancelAll()
  })

  it('"Always allow" of a tool leaves its open request that must not offer it waiting for its own answer', async () => {
    const { requests, canUseTool, permissions } = gate()
    const guarded = canUseTool('mcp__github__create_issue', { title: 'one' }, { signal: new AbortController().signal, suppressAlwaysAllowRule: true })
    const plain = call(canUseTool, 'mcp__github__create_issue', { title: 'two' })
    permissions.answer(requests()[1]?.requestId ?? '', 'always_allow')
    expect(await plain).toMatchObject({ behavior: 'allow' })
    expect(permissions.pending).toBe(1)
    permissions.answer(requests()[0]?.requestId ?? '', 'deny')
    expect(await guarded).toEqual({ behavior: 'deny', message: DENIED_MESSAGE })
  })

  it('the remembered key never reaches the request event', () => {
    const { requests, canUseTool, permissions } = gate()
    void call(canUseTool, 'Bash', { command: 'npm test' })
    expect(Object.keys(requests()[0] ?? {})).not.toContain('remember')
    permissions.cancelAll()
  })

  it('a request refused by Interrupt or the close gives the cancelled answer, as before', async () => {
    const { canUseTool, permissions } = gate()
    const answer = canUseTool('Bash', BASH, { signal: new AbortController().signal })
    permissions.cancelAll()
    expect(await answer).toEqual({ behavior: 'deny', message: CANCELLED_MESSAGE, interrupt: true })
  })

  it('an option the request does not offer is refused, and the request stays open', async () => {
    const { requests, canUseTool, permissions } = gate()
    void canUseTool('Bash', BASH, { signal: new AbortController().signal, suppressAlwaysAllowRule: true })
    const requestId = requests()[0]?.requestId ?? ''
    expect(() => permissions.answer(requestId, 'always_allow')).toThrow(/does not offer/)
    expect(() => permissions.answer(requestId, 'maybe')).toThrow(/does not offer/)
    expect(permissions.pending).toBe(1)
    permissions.cancelAll()
  })
})
