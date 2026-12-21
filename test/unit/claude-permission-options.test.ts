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
    ['WebFetch', { url: 'https://docs.example.com/a' }, 'Always allow this host'],
    ['mcp__github__create_issue', { title: 'one' }, 'Always allow this tool'],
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
    ['Edit', { file_path: 42 }],
    ['NotebookEdit', { file_path: '/work/a.ipynb' }],
  ])('%s with no target in its input offers no "Always allow"', (tool, input) => {
    const { requests, canUseTool, permissions } = gate()
    void call(canUseTool, tool, input)
    expect(requests()[0]?.options.map((option) => option.id)).toEqual(['allow', 'deny'])
    permissions.cancelAll()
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
