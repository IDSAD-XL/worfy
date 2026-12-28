// The renderer's side of permission requests (ticket 21): the card in the transcript
// (session/PermissionCard.tsx through rows/PermissionRequest.tsx), the "Needs permission" badge on
// a Session Node (canvas/badges/NeedsPermission.tsx), and where a clicked notification opens
// (session/notification-target.ts). Against a fake bridge.
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mcpCallTitle } from '../../src/shared/agent/codex-request'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { SessionNodeView } from '../../src/shared/ipc/sessions'

type Request = Extract<AgentEvent, { type: 'permission_request' }>

const COMMAND = 'git push origin fix/09-bid-race && echo "a long tail that must stay visible to the very end"'

const request = (overrides: Partial<Request> = {}): Request => ({
  type: 'permission_request',
  requestId: 'req-1',
  toolName: 'Bash',
  toolUseId: 'toolu_1',
  input: { command: COMMAND, description: 'Push the branch' },
  title: null,
  description: 'Push the branch',
  blockedPath: null,
  subject: 'Bash',
  options: [{ id: 'allow', label: 'Allow', kind: 'allow' }, { id: 'always_allow', label: 'Always allow', kind: 'allow_always' }, { id: 'deny', label: 'Deny', kind: 'deny' }],
  suggestions: [],
  ...overrides,
})

/** Codex's answers to an approval (CODEX_APPROVAL_OPTIONS of src/main/vendors/codex/approvals.ts). */
const CODEX_OPTIONS: Request['options'] = [
  { id: 'accept', label: 'Accept', kind: 'allow' },
  { id: 'acceptForSession', label: 'Accept for this Session', kind: 'allow_always' },
  { id: 'decline', label: 'Decline', kind: 'deny' },
  { id: 'cancel', label: 'Decline and stop the turn', kind: 'deny' },
]

const nodeView = (overrides: Partial<SessionNodeView> = {}): SessionNodeView => ({
  projectId: 'alpha',
  nodeId: 'node-7',
  vendor: 'claude',
  sessionId: 'sdk-7',
  sdkSessionId: 'sdk-7',
  state: 'needs_permission',
  error: null,
  cwd: '/Users/test/alpha',
  model: null,
  version: 1,
  ...overrides,
})

const asked: { channel: string; input: unknown }[] = []
const handlers = new Map<string, (payload: unknown) => void>()
let answers: Record<string, (input: unknown) => unknown>

beforeEach(() => {
  vi.resetModules()
  asked.length = 0
  handlers.clear()
  answers = {
    'agent.permission': () => ({ answered: true }),
    'sessions.views': () => ({ views: [] }),
  }
  const bridge = {
    invoke: (channel: string, input: unknown) => {
      asked.push({ channel, input })
      const answer = answers[channel]
      return Promise.resolve(answer ? { ok: true, value: answer(input) } : { ok: false, error: `no ${channel}` })
    },
    on: (channel: string, handler: (payload: unknown) => void) => {
      handlers.set(channel, handler)
      return handlers.size
    },
    off: () => undefined,
  } as unknown as WorfyBridge
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
})

afterEach(() => {
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const emit = (sessionId: string, event: AgentEvent) => act(() => handlers.get('agent.event')?.({ sessionId, event }))

async function renderTranscript(events: AgentEvent[], sessionId: string | null = 's1') {
  const { Transcript } = await import('../../src/renderer/session/Transcript')
  return render(<Transcript events={events} sessionId={sessionId} />)
}

describe('the permission card', () => {
  it('shows the tool and the whole Bash command monospaced, with Allow / Always allow / Deny', async () => {
    await renderTranscript([request()])
    const card = screen.getByTestId('permission-card')
    expect(within(card).getByTestId('permission-tool').textContent).toBe('Bash')
    const input = within(card).getByTestId('permission-input')
    expect(input.textContent).toBe(COMMAND)
    expect(input.className).toContain('w-mono')
    expect(within(card).getByText('Push the branch')).toBeTruthy()
    expect(within(card).getByTestId('permission-allow').textContent).toBe('Allow')
    expect(within(card).getByTestId('permission-always-allow').textContent).toBe('Always allow')
    expect(within(card).getByTestId('permission-deny').textContent).toBe('Deny')
  })

  // worfy-polish ticket 253: the label says what "Always allow" remembers; the tooltip must not say the whole tool.
  it('shows the label of the "Always allow" option as given, and its tooltip names no tool', async () => {
    const options: Request['options'] = [{ id: 'allow', label: 'Allow', kind: 'allow' }, { id: 'always_allow', label: 'Always allow this command', kind: 'allow_always' }, { id: 'deny', label: 'Deny', kind: 'deny' }]
    await renderTranscript([request({ options })])
    const always = within(screen.getByTestId('permission-card')).getByTestId('permission-always-allow')
    expect(always.textContent).toBe('Always allow this command')
    expect(always.getAttribute('title')).toBe('Until this Session ends')
  })

  it('draws Allow as the primary Button, Always allow as the secondary, Deny as the quiet danger one', async () => {
    await renderTranscript([request()])
    const card = screen.getByTestId('permission-card')
    const classes = (testId: string) => [...within(card).getByTestId(testId).classList]
    expect(classes('permission-allow')).toEqual(['w-button', 'w-button--primary'])
    expect(classes('permission-always-allow')).toEqual(['w-button', 'w-button--secondary'])
    expect(classes('permission-deny')).toEqual(['w-button', 'w-button--danger', 'w-button--quiet'])
  })

  it.each([
    ['permission-allow', 'allow'],
    ['permission-always-allow', 'always_allow'],
    ['permission-deny', 'deny'],
  ])('%s answers %s for this request of this Session', async (testId, decision) => {
    await renderTranscript([request()])
    await act(async () => {
      fireEvent.click(screen.getByTestId(testId))
      await Promise.resolve()
    })
    expect(asked.filter((each) => each.channel === 'agent.permission')).toEqual([{ channel: 'agent.permission', input: { sessionId: 's1', requestId: 'req-1', decision } }])
  })

  it('says how the request was resolved and drops its buttons', async () => {
    const { useSessionLog } = await import('../../src/renderer/session/store')
    const { Transcript } = await import('../../src/renderer/session/Transcript')
    function Live() {
      const log = useSessionLog('s1')
      return <Transcript events={log.events} sessionId="s1" />
    }
    render(<Live />)
    emit('s1', request())
    expect(screen.getByTestId('permission-card').dataset.resolution).toBe('open')
    emit('s1', { type: 'permission_resolved', requestId: 'req-1', decision: 'cancelled' })
    const card = screen.getByTestId('permission-card')
    expect(card.dataset.resolution).toBe('cancelled')
    expect(within(card).getByTestId('permission-resolution').textContent).toBe('Cancelled')
    expect(within(card).queryByTestId('permission-allow')).toBeNull()
  })

  // A Product Session's write outside its folder (worfy-polish ticket 82): the same card, its three answers,
  // and an «Always allow in <folder>» that says where it allows, not "until this Session ends".
  it('asks about a Product Session write outside its folder: the file, Allow once / Always allow in <folder> / Deny, and the folder once allowed', async () => {
    const { useSessionLog } = await import('../../src/renderer/session/store')
    const { Transcript } = await import('../../src/renderer/session/Transcript')
    function Live() {
      const log = useSessionLog('s1')
      return <Transcript events={log.events} sessionId="s1" />
    }
    render(<Live />)
    const path = '/repo/context/strong/brief.md'
    const folder = '/repo/context/strong'
    emit(
      's1',
      request({
        toolName: 'Write',
        subject: 'Write',
        input: { file_path: path, content: 'x' },
        title: `Product Session wants to write ${path}`,
        description: null,
        blockedPath: path,
        options: [{ id: 'allow', label: 'Allow once', kind: 'allow' }, { id: 'always_allow_folder', label: `Always allow in ${folder}`, kind: 'allow_always' }, { id: 'deny', label: 'Deny', kind: 'deny' }],
        productWrite: { path, folder },
      }),
    )
    const card = screen.getByTestId('permission-card')
    expect(within(card).getByText(`Product Session wants to write ${path}`)).toBeTruthy()
    expect(within(card).getByTestId('permission-blocked-path').textContent).toBe(path)
    expect([...card.querySelectorAll('button')].map((button) => button.textContent)).toEqual(['Allow once', `Always allow in ${folder}`, 'Deny'])
    expect(within(card).getByTestId('permission-always-allow').getAttribute('title')).toContain(`Product Session may write in ${folder} from now on`)
    emit('s1', { type: 'permission_resolved', requestId: 'req-1', decision: 'always_allow_folder' })
    expect(within(screen.getByTestId('permission-card')).getByTestId('permission-resolution').textContent).toBe(`Always allowed in ${folder}`)
  })

  it('offers no "Always allow" when Claude Code says the request must not', async () => {
    await renderTranscript([request({ options: [{ id: 'allow', label: 'Allow', kind: 'allow' }, { id: 'deny', label: 'Deny', kind: 'deny' }] })])
    expect(screen.queryByTestId('permission-always-allow')).toBeNull()
    expect(screen.getByTestId('permission-allow')).toBeTruthy()
  })

  it('shows another tool’s input as JSON', async () => {
    await renderTranscript([request({ toolName: 'Write', input: { file_path: '/tmp/a.txt', content: 'hi' } })])
    expect(JSON.parse(screen.getByTestId('permission-input').textContent ?? '')).toEqual({ file_path: '/tmp/a.txt', content: 'hi' })
  })

  // worfy-multi-vendor ticket 25: a Codex approval, as its driver puts it (approvalAsk of
  // src/main/vendors/codex/approvals.ts; test/unit/codex-items.test.ts holds the driver to it).
  it("shows a Codex command whole with the folder it runs in, and Codex's four answers in its order", async () => {
    await renderTranscript([
      request({
        toolName: 'commandExecution',
        toolUseId: 'cmd_1',
        subject: COMMAND,
        input: { command: COMMAND, cwd: '/work/alpha' },
        title: 'Codex wants to run a command',
        description: 'The command runs outside the sandbox.',
        options: CODEX_OPTIONS,
      }),
    ])
    const card = screen.getByTestId('permission-card')
    expect(within(card).getByTestId('permission-tool').textContent).toBe(COMMAND)
    const input = within(card).getByTestId('permission-input')
    expect(input.textContent).toBe(COMMAND)
    expect(input.className).toContain('w-permission__input--command')
    expect(within(card).getByTestId('permission-cwd').textContent).toBe('in /work/alpha')
    expect(within(card).getByText('The command runs outside the sandbox.')).toBeTruthy()
    const buttons = within(card).getAllByRole('button')
    expect(buttons.map((button) => [button.textContent, button.dataset.optionId])).toEqual([
      ['Accept', 'accept'],
      ['Accept for this Session', 'acceptForSession'],
      ['Decline', 'decline'],
      ['Decline and stop the turn', 'cancel'],
    ])
    await act(async () => {
      fireEvent.click(buttons[3]!)
      await Promise.resolve()
    })
    expect(asked.filter((each) => each.channel === 'agent.permission')).toEqual([{ channel: 'agent.permission', input: { sessionId: 's1', requestId: 'req-1', decision: 'cancel' } }])
  })

  it('shows the files a Codex change would write, one per line, and no folder', async () => {
    const changes = [
      { path: '/work/alpha/README.md', kind: { type: 'update', move_path: null }, diff: '-old\n+new\n' },
      { path: '/work/alpha/docs/notes.md', kind: { type: 'add' }, diff: '+hi\n' },
    ]
    await renderTranscript([
      request({
        toolName: 'fileChange',
        toolUseId: 'patch_1',
        subject: changes.map((change) => change.path).join(', '),
        input: { changes },
        title: 'Codex wants to change files',
        description: null,
        options: CODEX_OPTIONS,
      }),
    ])
    const card = screen.getByTestId('permission-card')
    expect(within(card).getByTestId('permission-tool').textContent).toBe('/work/alpha/README.md, /work/alpha/docs/notes.md')
    expect(within(card).getByTestId('permission-input').textContent).toBe('/work/alpha/README.md\n/work/alpha/docs/notes.md')
    expect(within(card).queryByTestId('permission-cwd')).toBeNull()
    expect(within(card).getAllByRole('button')).toHaveLength(4)
  })

  // worfy-polish ticket 266: an update that renames its file writes at the new path too.
  it('names where a Codex change moves a file to, whole, beside the file; the other files stay one path each', async () => {
    const destination = '/Users/test/somewhere/else/entirely/outside/the/project/README-renamed.md'
    const changes = [
      { path: '/work/alpha/README.md', kind: { type: 'update', move_path: destination }, diff: '-old\n+new\n' },
      { path: '/work/alpha/docs/notes.md', kind: { type: 'update', move_path: null }, diff: '-a\n+b\n' },
      { path: '/work/alpha/new.md', kind: { type: 'add' }, diff: '+hi\n' },
      { path: '/work/alpha/gone.md', kind: { type: 'delete' }, diff: '-bye\n' },
    ]
    await renderTranscript([
      request({ toolName: 'fileChange', toolUseId: 'patch_1', subject: 'the subject', input: { changes }, title: 'Codex wants to change files', description: null, options: CODEX_OPTIONS }),
    ])
    expect(screen.getByTestId('permission-input').textContent).toBe(
      `/work/alpha/README.md → ${destination}\n/work/alpha/docs/notes.md\n/work/alpha/new.md\n/work/alpha/gone.md`,
    )
  })

  // worfy-polish ticket 284: a name of a file cannot draw a line, or an order of letters, of its own.
  it('shows a file name with a line break, a bidi override or another hidden character as one line that spells it out, where the file moves to as well', async () => {
    const changes = [
      { path: '/work/alpha/a\n/work/alpha/b.md', kind: { type: 'add' }, diff: '' },
      { path: '/work/alpha/\u202Ec.md', kind: { type: 'update', move_path: '/work/alpha/\u202Edm.d\r\n\u2028\u200B' }, diff: '' },
    ]
    const shown = ['/work/alpha/a\\u000A/work/alpha/b.md', '/work/alpha/\\u202Ec.md → /work/alpha/\\u202Edm.d\\u000D\\u000A\\u2028\\u200B']
    const subject = `${changes[0]!.path}, ${changes[1]!.path} → ${changes[1]!.kind.move_path}`
    await renderTranscript([request({ toolName: 'fileChange', subject, input: { changes }, blockedPath: '/out\u202Eside', options: CODEX_OPTIONS })])
    const card = screen.getByTestId('permission-card')
    expect(within(card).getByTestId('permission-input').textContent).toBe(shown.join('\n'))
    expect(within(card).getByTestId('permission-tool').textContent).toBe(shown.join(', '))
    expect(within(card).getByTestId('permission-blocked-path').textContent).toBe('/out\\u202Eside')
  })

  it('spells out the hidden characters of a command, of its folder and of an input shown as JSON, and keeps their lines and tabs', async () => {
    const hidden = (toolName: string, input: unknown, subject: string) => request({ toolName, input, subject, requestId: toolName })
    await renderTranscript([
      hidden('commandExecution', { command: 'if true; then\n\techo a\r\nfi # \u202E\r', cwd: '/work/\u2066alpha\n' }, 'echo \u202Ea\nb'),
      hidden('mcp__demo__tool', { text: 'a\u202Eb' }, 'mcp__demo__tool'),
    ])
    const [command, other] = screen.getAllByTestId('permission-card')
    expect(within(command!).getByTestId('permission-input').textContent).toBe('if true; then\n\techo a\r\nfi # \\u202E\\u000D')
    expect(within(command!).getByTestId('permission-tool').textContent).toBe('echo \\u202Ea\nb')
    expect(within(command!).getByTestId('permission-cwd').textContent).toBe('in /work/\\u2066alpha\\u000A')
    expect(within(other!).getByTestId('permission-input').textContent).toBe('{\n  "text": "a\\u202Eb"\n}')
  })

  it('spells out the hidden characters of the folder «Always allow in <folder>» allows: on the button, in its tooltip and once answered', async () => {
    const folder = '/work/\u202Eahpla'
    const shown = '/work/\\u202Eahpla'
    const always = { id: 'always_allow_folder', label: `Always allow in ${folder}`, kind: 'allow_always' as const }
    await renderTranscript([request({ toolName: 'Write', subject: 'Write', input: { file_path: `${folder}/a.md` }, productWrite: { path: `${folder}/a.md`, folder }, options: [always] })])
    const button = screen.getByTestId('permission-always-allow')
    expect(button.textContent).toBe(`Always allow in ${shown}`)
    expect(button.getAttribute('title')).toContain(`may write in ${shown} from now on`)
    emit('s1', { type: 'permission_resolved', requestId: 'req-1', decision: always.id })
    expect(screen.getByTestId('permission-resolution').textContent).toBe(`Always allowed in ${shown}`)
  })

  // A tool of an MCP server may take fields of the same names; what else it takes must not be left out.
  it.each([
    ['mcp__demo__run', { command: 'ls', cwd: '/work/alpha', host: 'prod.example', sudo: true }],
    ['mcp__demo__run', { command: 'ls', cwd: null, network: { host: 'one.example', protocol: 'https' } }],
    ['mcp__demo__patch', { changes: [{ path: 'a.md', mode: '777' }], force: true }],
    ['WebSearch', { command: 'ls', cwd: '/', query: 'x' }],
    ['commandExecution', { changes: [{ path: 'a.md' }], command: null }],
    ['fileChange', { command: 'ls', cwd: '/work/alpha' }],
  ])("shows the whole input of %s as JSON, though it has the fields of a command or of a file change: %j", async (toolName, input) => {
    await renderTranscript([request({ toolName, subject: toolName, input })])
    const shown = screen.getByTestId('permission-input')
    expect(JSON.parse(shown.textContent ?? '')).toEqual(input)
    expect(shown.className).not.toContain('w-permission__input--command')
    expect(screen.queryByTestId('permission-cwd')).toBeNull()
  })

  it.each(['PowerShell', 'Monitor'])('shows the command of %s whole, as one of Bash; without a command, the input as JSON', async (toolName) => {
    const view = await renderTranscript([request({ toolName, subject: toolName, input: { command: COMMAND, description: 'x' } })])
    expect(screen.getByTestId('permission-input').textContent).toBe(COMMAND)
    view.unmount()
    const input = { ws: { url: 'wss://events.example.com' }, description: 'x', timeout_ms: 1000 }
    await renderTranscript([request({ toolName, subject: toolName, input })])
    expect(JSON.parse(screen.getByTestId('permission-input').textContent ?? '')).toEqual(input)
  })

  // worfy-polish ticket 507.
  describe('why the Vendor asks', () => {
    const reasonOf = async (overrides: Partial<Request>): Promise<HTMLElement | null> => {
      const { unmount } = await renderTranscript([request(overrides)])
      const line = within(screen.getByTestId('permission-card')).queryByTestId('permission-reason')
      unmount()
      return line
    }

    it('one line in the look of the other notes, above the path the request is about', async () => {
      await renderTranscript([request({ reason: 'No permission rule allows this command', blockedPath: '/work/beta' })])
      const line = screen.getByTestId('permission-reason')
      expect(line.textContent).toBe('Why it asks: No permission rule allows this command')
      expect(line.className).toBe(screen.getByTestId('permission-blocked-path').className)
      expect(line.nextElementSibling).toBe(screen.getByTestId('permission-blocked-path'))
      expect(line.getAttribute('title')).toBeNull()
    })

    it('its lines are one, and its hidden characters are spelled out', async () => {
      expect((await reasonOf({ reason: ' guard:\r\n\twrite\u202E a\u2028file\n' }))?.textContent).toBe('Why it asks: guard: write\\u202E a\\u2028file')
    })

    it('one of 300 characters is whole; a longer one is cut, longer in the tooltip', async () => {
      const whole = await reasonOf({ reason: '\u{1F600}'.repeat(300) })
      expect(whole?.textContent).toBe(`Why it asks: ${'\u{1F600}'.repeat(300)}`)
      expect(whole?.getAttribute('title')).toBeNull()
      const cut = await reasonOf({ reason: `${'\u{1F600}'.repeat(300)}\u200Bend` })
      expect(cut?.textContent).toBe(`Why it asks: ${'\u{1F600}'.repeat(300)}…`)
      expect(cut?.getAttribute('title')).toBe(`${'\u{1F600}'.repeat(300)}\\u200Bend`)
    })

    it('its length counts as it is shown: hidden characters spelled out, none cut in two; the tooltip has an end too', async () => {
      const line = await reasonOf({ reason: `a${'\u200B'.repeat(1_000)}` })
      // 6 characters each: 49 of them and the "a" are 295, 333 are 1999.
      expect(line?.textContent).toBe(`Why it asks: a${'\\u200B'.repeat(49)}…`)
      expect(line?.getAttribute('title')).toBe(`a${'\\u200B'.repeat(333)}…`)
      expect((await reasonOf({ reason: 'x'.repeat(1_000_000) }))?.getAttribute('title')).toBe(`${'x'.repeat(2_000)}…`)
    })

    it('the hidden characters of what stands above the input, the reason of Codex or a description, are spelled out', async () => {
      await renderTranscript([request({ description: 'Writes a\u202Eb' })])
      expect(screen.getByText('Writes a\\u202Eb')).toBeTruthy()
    })

    it('the title and the question about an MCP tool on Codex are one line each, a line break in them spelled out too (worfy-polish ticket 509)', async () => {
      const title = mcpCallTitle('cap\u202Eture\nin /safe', 'ec\u200Bho')
      const { unmount } = await renderTranscript([request({ toolName: 'mcp__capture__echo', title, description: null })])
      expect(screen.getByText('Codex wants to call the tool ec\\u200Bho of the MCP server cap\\u202Eture\\u000Ain /safe')).toBeTruthy()
      unmount()
      await renderTranscript([request({ toolName: 'mcp__capture__echo', title, description: 'Send\u200B it?\nin /safe' })])
      expect(screen.getByText('Send\\u200B it?\\u000Ain /safe')).toBeTruthy()
    })

    it('no line without a reason; the one Codex gives stands once, in its place', async () => {
      expect(await reasonOf({})).toBeNull()
      await renderTranscript([request({ toolName: 'commandExecution', subject: COMMAND, input: { command: COMMAND, cwd: null }, title: 'Codex wants to run a command', description: 'It writes outside the sandbox.', options: CODEX_OPTIONS })])
      expect(screen.queryByTestId('permission-reason')).toBeNull()
      expect(screen.getAllByText(/It writes outside the sandbox\./u)).toHaveLength(1)
    })
  })

  describe('what a request asks for besides its command', () => {
    const NOTES = ['permission-unsandboxed', 'permission-domains', 'permission-stdin', 'permission-network', 'permission-background', 'permission-deletes', 'permission-field']
    /** The notes of the card of a call, in the order the card shows them. */
    async function notesOf(toolName: string, input: unknown): Promise<string[]> {
      const view = await renderTranscript([request({ toolName, input, subject: toolName, options: CODEX_OPTIONS })])
      const notes = [...view.container.querySelectorAll<HTMLElement>('[data-testid]')].filter((each) => NOTES.includes(each.dataset.testid ?? ''))
      const texts = notes.map((each) => each.textContent ?? '')
      view.unmount()
      return texts
    }
    const UNSANDBOXED = 'Asks to run outside the sandbox'

    // worfy-polish ticket 282: the fields of the shell tools (SHELL_FIELDS of src/main/agent/tool-targets.ts).
    it.each(['Bash', 'PowerShell', 'Monitor'])('%s: running outside the sandbox and every domain it asks to open; nothing without the fields', async (tool) => {
      expect(await notesOf(tool, { command: 'npm ci', dangerouslyDisableSandbox: true, allowed_domains: ['registry.npmjs.org', '*.example.org:8443'] })).toEqual([
        UNSANDBOXED,
        'Asks the sandbox to open: registry.npmjs.org, *.example.org:8443',
      ])
      expect(await notesOf(tool, { command: 'npm ci', dangerouslyDisableSandbox: true })).toEqual([UNSANDBOXED])
      expect(await notesOf(tool, { command: 'npm ci', allowed_domains: ['registry.npmjs.org'] })).toEqual(['Asks the sandbox to open: registry.npmjs.org'])
      expect(await notesOf(tool, { command: 'npm ci' })).toEqual([])
      expect(await notesOf(tool, { command: 'npm ci', dangerouslyDisableSandbox: false, allowed_domains: [] })).toEqual([])
    })

    it('a value of a form worfy does not know is shown, not passed over, and a domain spells out its hidden characters', async () => {
      expect(await notesOf('Bash', { command: 'npm ci', dangerouslyDisableSandbox: 'true', allowed_domains: 'one.example' })).toEqual([UNSANDBOXED, 'Asks the sandbox to open: one.example'])
      expect(await notesOf('Bash', { command: 'npm ci', allowed_domains: ['\u202Emoc.live', { host: 'x' }] })).toEqual(['Asks the sandbox to open: \\u202Emoc.live, {"host":"x"}'])
    })

    it('a shell call: that it runs in the background, and each field worfy does not know; not its time limit or description', async () => {
      // unscaled: a field of the tool's input the card reads, not a limit of this test
      const known = { command: 'npm ci', description: 'Install', timeout: 1000, timeout_ms: 1000 }
      expect(await notesOf('Bash', known)).toEqual([])
      expect(await notesOf('Bash', { ...known, run_in_background: false })).toEqual([])
      expect(await notesOf('Bash', { ...known, run_in_background: true })).toEqual(['Runs in the background'])
      expect(await notesOf('Bash', { ...known, env: { PATH: '/x\u202E' }, cwd: '/', 'a\nb': 1, dangerouslyDisableSandbox: true })).toEqual([
        UNSANDBOXED,
        'env: {"PATH":"/x\\u202E"}',
        'cwd: "/"',
        'a\\u000Ab: 1',
      ])
      // Without a command the whole input is shown as JSON already.
      expect(await notesOf('Monitor', { ws: { url: 'wss://events.example.com' }, env: {} })).toEqual([])
    })

    it('a Codex command: each field worfy does not know, a network of another form among them', async () => {
      const network = { host: 'one.example', protocol: 'https' }
      expect(await notesOf('commandExecution', { command: 'ls', cwd: null, network, env: 'x' })).toEqual(['Network access to one.example (https)', 'env: "x"'])
      expect(await notesOf('commandExecution', { command: 'ls', cwd: null, network: 'all' })).toEqual(['network: "all"'])
    })

    it('a Codex file change: the files it deletes', async () => {
      const change = (path: string, type: string) => ({ path, kind: { type }, diff: '' })
      expect(await notesOf('fileChange', { changes: [change('a.md', 'add'), change('b\n.md', 'delete'), change('c.md', 'delete')] })).toEqual(['Deletes: b\\u000A.md, c.md'])
      expect(await notesOf('fileChange', { changes: [change('a.md', 'add')] })).toEqual([])
      expect(await notesOf('mcp__demo__patch', { changes: [change('a.md', 'delete')] })).toEqual([])
    })

    it('the `allowed_domains` of WebSearch filters its results: no note', async () => {
      expect(await notesOf('WebSearch', { query: 'x', allowed_domains: ['example.com'] })).toEqual([])
    })

    // worfy-polish ticket 284: the input as approvalAsk of src/main/vendors/codex/approvals.ts puts it.
    it('a Codex request for network access: the host and the protocol, with a command and without one', async () => {
      const network = { host: 'one.example', protocol: 'https' }
      expect(await notesOf('commandExecution', { command: 'curl one.example', cwd: '/work/alpha', network })).toEqual(['Network access to one.example (https)'])
      expect(await notesOf('commandExecution', { command: null, cwd: null, network: { host: 'one\u202E.example', protocol: 'socks5Tcp' } })).toEqual(['Network access to one\\u202E.example (socks5Tcp)'])
      expect(await notesOf('commandExecution', { command: 'ls', cwd: '/work/alpha' })).toEqual([])
      expect(await notesOf('mcp__demo__tool', { network })).toEqual([])
    })

    // worfy-polish ticket 295: a card with Codex's reason does not show the title, which says it too.
    it('a Codex request for input to a running command says so', async () => {
      const network = { host: 'one.example', protocol: 'https' }
      expect(await notesOf('commandExecution', { command: 'y', cwd: '/work/alpha', stdin: true })).toEqual(['Input to a running command'])
      expect(await notesOf('commandExecution', { command: 'y', cwd: '/work/alpha', stdin: true, network })).toEqual(['Input to a running command', 'Network access to one.example (https)'])
      expect(await notesOf('commandExecution', { command: 'y', cwd: '/work/alpha', stdin: 'x' })).toEqual(['stdin: "x"'])
      expect(await notesOf('Bash', { command: 'y', stdin: true })).toEqual(['stdin: true'])
    })
  })

  it('says so when the request is no longer open', async () => {
    answers['agent.permission'] = () => ({ answered: false })
    await renderTranscript([request()])
    await act(async () => {
      fireEvent.click(screen.getByTestId('permission-allow'))
      await Promise.resolve()
    })
    expect(screen.getByRole('alert').textContent).toBe('This request is no longer open')
  })

  // worfy-polish ticket 518.
  it.each([
    ['agent.permission: Mini did not answer in time', 'Mini did not answer in time: the answer may have gone through'],
    ['agent.permission failed: This Session is closed', 'This Session is closed'],
  ])('a click that failed with "%s" says why without the channel, until the request is resolved', async (error, said) => {
    await renderTranscript([request()])
    ;(globalThis as { worfy?: WorfyBridge }).worfy!.invoke = () => Promise.resolve({ ok: false, error })
    await act(async () => {
      fireEvent.click(screen.getByTestId('permission-allow'))
      await Promise.resolve()
    })
    expect(screen.getByRole('alert').textContent).toBe(said)
    act(() => handlers.get('agent.event')!({ sessionId: 's1', event: { type: 'permission_resolved', requestId: 'req-1', decision: 'allow' } }))
    expect(screen.getByTestId('permission-resolution').textContent).toBe('Allowed')
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

// worfy-profile-proposal ticket 05: an agent's proposed change of a Profile field, as profileChangeAsker of
// src/main/agent/profile-change.ts puts it on the Session's gate — its own head and rows, Accept and Decline.
describe('the card of a proposed Profile change', () => {
  const REASON = 'land waits for ci-ok, the one check that covers every job'
  const PROPOSED = { field: 'workflow.ci_check', current: null, proposed: 'ci-ok', reason: REASON }
  const proposal = (input: unknown = PROPOSED): Request =>
    request({
      requestId: 'req-p',
      toolName: 'profile_propose',
      toolUseId: null,
      subject: 'worfy:profile-change',
      input,
      title: 'Agent proposes workflow.ci_check = ci-ok',
      description: typeof (input as { reason?: unknown }).reason === 'string' ? (input as { reason: string }).reason : null,
      options: [{ id: 'allow', label: 'Accept', kind: 'allow' }, { id: 'deny', label: 'Decline', kind: 'deny' }],
    })
  const row = (card: HTMLElement, name: string) => within(card).getByRole('definition', { name })

  async function renderLive() {
    const { useSessionLog } = await import('../../src/renderer/session/store')
    const { Transcript } = await import('../../src/renderer/session/Transcript')
    function Live() {
      const log = useSessionLog('s1')
      return <Transcript events={log.events} sessionId="s1" />
    }
    render(<Live />)
  }

  it('shows the field, Now and Proposed as JSON, the reason, and Accept / Decline; Accept answers with its id', async () => {
    await renderTranscript([proposal()])
    const card = screen.getByTestId('permission-card')
    expect(within(card).getByText('Profile change proposed')).toBeTruthy()
    expect(within(card).queryByText('Permission request')).toBeNull()
    expect(row(card, 'Field').textContent).toBe('workflow.ci_check')
    expect(row(card, 'Now').textContent).toBe('null')
    expect(row(card, 'Proposed').textContent).toBe('"ci-ok"')
    expect(row(card, 'Reason').textContent).toBe(REASON)
    expect(within(card).queryByTestId('permission-input')).toBeNull()
    expect(within(card).getAllByRole('button').map((button) => button.textContent)).toEqual(['Accept', 'Decline'])
    await act(async () => {
      fireEvent.click(within(card).getByRole('button', { name: 'Accept' }))
      await Promise.resolve()
    })
    expect(asked.filter((each) => each.channel === 'agent.permission')).toEqual([{ channel: 'agent.permission', input: { sessionId: 's1', requestId: 'req-p', decision: 'allow' } }])
  })

  it('tells an empty string from null: Now "" and Proposed null', async () => {
    await renderTranscript([proposal({ field: 'worktree.base', current: '', proposed: null, reason: REASON })])
    const card = screen.getByTestId('permission-card')
    expect(row(card, 'Now').textContent).toBe('""')
    expect(row(card, 'Proposed').textContent).toBe('null')
  })

  it('spells out a bidi override and other hidden characters in Proposed, so it shows what Accept writes', async () => {
    // U+202E turns what follows right to left: "main" would read as "niam"; U+0085 and U+2028 break or hide.
    await renderTranscript([proposal({ field: 'worktree.base', current: 'origin/main', proposed: 'origin/‮niam\u0085x y', reason: REASON })])
    const card = screen.getByTestId('permission-card')
    expect(row(card, 'Proposed').textContent).toBe('"origin/\\u202Eniam\\u0085x\\u2028y"')
    expect(row(card, 'Now').textContent).toBe('"origin/main"')
  })

  it.each([
    ['allow', 'Accepted'],
    ['deny', 'Declined'],
  ])('answered %s, says «%s» and drops its buttons', async (decision, said) => {
    await renderLive()
    emit('s1', proposal())
    emit('s1', { type: 'permission_resolved', requestId: 'req-p', decision })
    const card = screen.getByTestId('permission-card')
    expect(within(card).getByTestId('permission-resolution').textContent).toBe(said)
    expect(within(card).queryAllByRole('button')).toEqual([])
  })

  it('on a read-only screen shows the proposal, and Accept and Decline are inactive and send nothing', async () => {
    vi.doMock('../../src/renderer/projects/useProjects', async (importOriginal) => ({ ...(await importOriginal<object>()), useReadOnly: () => 'Studio gives this Machine read-only access' }))
    try {
      await renderTranscript([proposal()])
      const card = screen.getByTestId('permission-card')
      expect(row(card, 'Proposed').textContent).toBe('"ci-ok"')
      for (const name of ['Accept', 'Decline']) {
        const button = within(card).getByRole('button', { name })
        expect(button.getAttribute('aria-disabled')).toBe('true')
        await act(async () => {
          fireEvent.click(button)
          await Promise.resolve()
        })
      }
      expect(asked.filter((each) => each.channel === 'agent.permission')).toEqual([])
    } finally {
      vi.doUnmock('../../src/renderer/projects/useProjects')
    }
  })

  it('shows a reason with HTML and markdown as the text it is', async () => {
    const reason = '<b>urgent</b> <a href="https://example.invalid">see</a> **now** [docs](https://example.invalid/docs)'
    await renderTranscript([proposal({ ...PROPOSED, reason })])
    const card = screen.getByTestId('permission-card')
    expect(row(card, 'Reason').textContent).toBe(reason)
    expect(within(card).queryByRole('link')).toBeNull()
    expect(card.querySelector('b, strong, a')).toBeNull()
  })

  it('folds a long reason with «Show all», and opens it whole', async () => {
    const height = vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(120)
    try {
      await renderTranscript([proposal({ ...PROPOSED, reason: `${REASON}\n`.repeat(12) })])
      const card = screen.getByTestId('permission-card')
      const text = () => row(card, 'Reason').firstElementChild as HTMLElement
      expect(text().style.overflow).toBe('hidden')
      const more = within(card).getByRole('button', { name: 'Show all' })
      expect(more.getAttribute('aria-expanded')).toBe('false')
      fireEvent.click(more)
      expect(within(card).getByRole('button', { name: 'Show less' }).getAttribute('aria-expanded')).toBe('true')
      expect(text().textContent).toBe(`${REASON}\n`.repeat(12))
      expect(text().style.overflow).toBe('')
      expect(text().getAttribute('style') ?? '').toBe('')
    } finally {
      height.mockRestore()
    }
  })

  it('drawn while hidden (no height yet), offers «Show all» once it shows and the reason overflows', async () => {
    // Every observer of the page, with the element it watches and whether it was let go; the transcript has its own.
    const observers: { target: Element | null; callback: () => void; disconnected: boolean }[] = []
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private readonly entry: (typeof observers)[number]
        constructor(callback: () => void) {
          this.entry = { target: null, callback, disconnected: false }
          observers.push(this.entry)
        }
        // As the browser's: the first call comes on observe(), with the size the element has then.
        observe(target: Element) {
          this.entry.target = target
          this.entry.callback()
        }
        unobserve() {}
        disconnect() {
          this.entry.disconnected = true
        }
      },
    )
    const sizes = { scrollHeight: 0 }
    const height = vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(() => sizes.scrollHeight)
    try {
      const { unmount } = await renderTranscript([proposal({ ...PROPOSED, reason: `${REASON}\n`.repeat(12) })])
      const card = screen.getByTestId('permission-card')
      const reason = row(card, 'Reason').firstElementChild
      const ofReason = observers.filter((each) => each.target === reason)
      expect(ofReason).toHaveLength(1)
      expect(within(card).queryByRole('button', { name: 'Show all' })).toBeNull()
      sizes.scrollHeight = 120
      act(() => ofReason[0]!.callback())
      expect(within(card).getByRole('button', { name: 'Show all' })).toBeTruthy()
      expect(ofReason[0]!.disconnected).toBe(false)
      unmount()
      expect(ofReason[0]!.disconnected).toBe(true)
    } finally {
      height.mockRestore()
      vi.unstubAllGlobals()
    }
  })

  it.each([
    ['without current', { field: 'workflow.ci_check', proposed: 'ci-ok', reason: REASON }],
    ['with a key more', { ...PROPOSED, note: 'hidden?' }],
    ['with a proposed number', { ...PROPOSED, proposed: 7 }],
    ['with a field number', { ...PROPOSED, field: 7 }],
    ['with a reason object', { ...PROPOSED, reason: {} }],
  ])('draws an input %s as any request: its JSON, and «Allowed» once allowed', async (_shape, input) => {
    await renderLive()
    emit('s1', proposal(input))
    const card = screen.getByTestId('permission-card')
    expect(within(card).getByText('Permission request')).toBeTruthy()
    expect(within(card).queryByText('Profile change proposed')).toBeNull()
    expect(JSON.parse(within(card).getByTestId('permission-input').textContent ?? '')).toEqual(input)
    emit('s1', { type: 'permission_resolved', requestId: 'req-p', decision: 'allow' })
    expect(within(screen.getByTestId('permission-card')).getByTestId('permission-resolution').textContent).toBe('Allowed')
  })

  it.each([
    ['another tool', { toolName: 'mcp__worfy-canvas__profile_propose', subject: 'mcp__worfy-canvas__profile_propose' }],
    ['another subject', { subject: 'profile_propose' }],
  ])('draws the four fields of %s as any request', async (_other, overrides) => {
    await renderTranscript([{ ...proposal(), ...overrides }])
    const card = screen.getByTestId('permission-card')
    expect(within(card).getByText('Permission request')).toBeTruthy()
    expect(JSON.parse(within(card).getByTestId('permission-input').textContent ?? '')).toEqual(PROPOSED)
  })
})

describe('the "Needs permission" badge', () => {
  const subject = { kind: 'session' as const, projectId: 'alpha', root: '/Users/test/alpha', sessionId: 'sdk-7' }

  it('shows on the Session that waits for an answer and opens it on a click', async () => {
    answers['sessions.views'] = () => ({ views: [nodeView()] })
    const { default: NeedsPermission } = await import('../../src/renderer/canvas/badges/NeedsPermission')
    const { useNavigation } = await import('../../src/renderer/session/navigation')
    render(<NeedsPermission subject={subject} />)
    const badge = await screen.findByTestId('badge-needs-permission')
    expect(badge.textContent).toContain('Needs permission')
    fireEvent.click(badge)
    expect(useNavigation.getState()).toMatchObject({ view: 'session', opened: { alpha: { nodeId: 'node-7', projectId: 'alpha' } } })
  })

  it('shows nothing for a Session that is busy, or for a Ticket', async () => {
    answers['sessions.views'] = () => ({ views: [nodeView({ state: 'busy' })] })
    const { default: NeedsPermission } = await import('../../src/renderer/canvas/badges/NeedsPermission')
    const { container } = render(<NeedsPermission subject={subject} />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(container.innerHTML).toBe('')
    expect(asked.some((each) => each.channel === 'sessions.views')).toBe(true)
  })

  it('shows on an idle Session while a request of its background Subagent waits, and goes once it is answered (worfy-polish ticket 408)', async () => {
    answers['sessions.views'] = () => ({ views: [nodeView({ state: 'idle' })] })
    const { default: NeedsPermission } = await import('../../src/renderer/canvas/badges/NeedsPermission')
    render(<NeedsPermission subject={subject} />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.queryByTestId('badge-needs-permission')).toBeNull()
    emit('sdk-7', request())
    expect(await screen.findByTestId('badge-needs-permission')).toBeTruthy()
    emit('sdk-7', { type: 'permission_resolved', requestId: 'req-1', decision: 'allow' })
    expect(screen.queryByTestId('badge-needs-permission')).toBeNull()
  })

  it('is in the badge slot', async () => {
    const { badges } = await import('../../src/renderer/canvas/badges/index')
    expect(badges.map((each) => each.id)).toContain('NeedsPermission')
  })
})

describe('the Session a notification opens', () => {
  it('is the Session Node that runs it, else the read-only Node of a registry Session in the active Project', async () => {
    answers['sessions.views'] = () => ({ views: [nodeView({ state: 'busy' })] })
    const { notificationTarget } = await import('../../src/renderer/session/notification-target')
    const { useSessionNodeViewOf } = await import('../../src/renderer/session/node-sessions')
    function Load() {
      useSessionNodeViewOf('alpha', 'sdk-7')
      return null
    }
    render(<Load />)
    await act(async () => {
      await Promise.resolve()
    })
    const project = { id: 'alpha', path: '/Users/test/alpha' }
    expect(notificationTarget({ sessionId: 'sdk-7', projectRoot: null }, project)).toEqual({ nodeId: 'node-7', projectId: 'alpha' })
    expect(notificationTarget({ sessionId: 'ext-1', projectRoot: '/Users/test/alpha' }, project)).toEqual({ nodeId: 'session:ext-1', projectId: 'alpha', external: { sessionId: 'ext-1' } })
    expect(notificationTarget({ sessionId: 'ext-1', projectRoot: '/Users/test/other' }, project)).toBeNull()
    expect(notificationTarget({ sessionId: 'nobody', projectRoot: null }, project)).toBeNull()
  })

  it('on Windows, finds a registry Session whose note spells the Project root with `\\` while the Project list keeps git\'s `C:/` (worfy-windows ticket 49)', async () => {
    const { notificationTarget } = await import('../../src/renderer/session/notification-target')
    const project = { id: 'worfy-635604d1', path: 'C:/Users/Someone/worfy' }
    const found = { nodeId: 'session:ext-1', projectId: 'worfy-635604d1', external: { sessionId: 'ext-1' } }
    expect(notificationTarget({ sessionId: 'ext-1', projectRoot: 'C:\\Users\\Someone\\worfy' }, project)).toEqual(found)
    expect(notificationTarget({ sessionId: 'ext-1', projectRoot: 'c:\\Users\\Someone\\worfy\\' }, project)).toEqual(found)
    expect(notificationTarget({ sessionId: 'ext-1', projectRoot: 'C:\\Users\\Someone\\worfy-two' }, project)).toBeNull()
    expect(notificationTarget({ sessionId: 'ext-1', projectRoot: 'C:\\Users\\Someone\\Worfy' }, project)).toBeNull()
  })

  it('a note of Linked machine A finds the Session Node of A\'s Project in a window on A; the same id without a Machine finds the Session of this Machine', async () => {
    // The window's views are of one Machine: here the Node that runs sdk-7.
    answers['sessions.views'] = () => ({ views: [nodeView({ state: 'busy' })] })
    const { notificationTarget, noteMachine } = await import('../../src/renderer/session/notification-target')
    const { useSessionNodeViewOf } = await import('../../src/renderer/session/node-sessions')
    function Load() {
      useSessionNodeViewOf('alpha', 'sdk-7')
      return null
    }
    render(<Load />)
    await act(async () => {
      await Promise.resolve()
    })
    const project = { id: 'alpha', path: '/Users/test/alpha' }
    const ofA = { sessionId: 'sdk-7', projectRoot: null, machineId: 'machine-a' }
    const local = { sessionId: 'sdk-7', projectRoot: null }
    expect(noteMachine(ofA)).toBe('machine-a')
    expect(noteMachine(local)).toBeNull()
    expect(noteMachine({ ...local, machineId: null })).toBeNull()
    // In a window on A (on B): A's note finds A's Node; a note of B's own Session is not looked for among A's.
    expect(notificationTarget(ofA, project, 'machine-a')).toEqual({ nodeId: 'node-7', projectId: 'alpha' })
    expect(notificationTarget(local, project, 'machine-a')).toBeNull()
    // In a window on this Machine: its own Session; A's note is not looked for here.
    expect(notificationTarget(local, project, null)).toEqual({ nodeId: 'node-7', projectId: 'alpha' })
    expect(notificationTarget(ofA, project, null)).toBeNull()
    expect(notificationTarget({ sessionId: 'ext-1', projectRoot: '/Users/test/alpha', machineId: 'machine-a' }, project, 'machine-a')).toEqual({
      nodeId: 'session:ext-1',
      projectId: 'alpha',
      external: { sessionId: 'ext-1' },
    })
  })
})

describe('the notification overlay', () => {
  const PROJECTS = { projects: [{ id: 'alpha', name: 'alpha', path: '/Users/test/alpha', branch: 'main' }], activeId: 'alpha', revision: 1 }

  async function mountOverlay() {
    const { default: NotificationTarget } = await import('../../src/renderer/canvas/overlays/NotificationTarget')
    const { useNavigation } = await import('../../src/renderer/session/navigation')
    const target = await import('../../src/renderer/session/notification-target')
    render(<NotificationTarget />)
    await act(async () => {
      await Promise.resolve()
    })
    return { opened: () => useNavigation.getState(), target }
  }

  it('in a window a click opened, takes the note from main and opens the Session once its view arrives', async () => {
    answers['projects.list'] = () => PROJECTS
    answers['notify.pending'] = () => ({ note: { sessionId: 'sdk-7', projectRoot: null } })
    // The Session Node's view comes only when the overlay asks for the Project's views.
    answers['sessions.views'] = () => ({ views: [nodeView({ state: 'busy' })] })
    const h = await mountOverlay()
    await vi.waitFor(() => expect(h.opened()).toMatchObject({ view: 'session', opened: { alpha: { nodeId: 'node-7', projectId: 'alpha' } } }))
    expect(asked.filter((each) => each.channel === 'notify.pending')).not.toHaveLength(0)
    expect(asked).toContainEqual({ channel: 'sessions.views', input: { projectId: 'alpha' } })
    expect(h.target.usePendingNote.getState().pending).toBeNull()
    // The Session is in the active Project: it is not selected again.
    expect(asked.filter((each) => each.channel === 'projects.select')).toEqual([])
  })

  describe('a note of a Session in another Project of this Machine (worfy-polish ticket 127)', () => {
    const TWO = { projects: [...PROJECTS.projects, { id: 'beta', name: 'beta', path: '/Users/test/beta', branch: 'main' }], activeId: 'alpha', revision: 1 }

    beforeEach(() => {
      answers['projects.list'] = () => TWO
      answers['projects.select'] = (input) => ({ ...TWO, activeId: (input as { id: string }).id, revision: 2 })
    })

    it('selects that Project, then opens the Session of its Node', async () => {
      // Only beta's views know the Session; the window has not asked for them before the note.
      answers['sessions.views'] = (input) => ({
        views: (input as { projectId: string }).projectId === 'beta' ? [nodeView({ projectId: 'beta', nodeId: 'node-9', sessionId: 'sdk-9', sdkSessionId: 'sdk-9', state: 'busy' })] : [],
      })
      answers['notify.pending'] = () => ({ note: { sessionId: 'sdk-9', projectRoot: null } })
      const h = await mountOverlay()
      await vi.waitFor(() => expect(h.opened()).toMatchObject({ view: 'session', opened: { beta: { nodeId: 'node-9', projectId: 'beta' } } }))
      expect(asked.filter((each) => each.channel === 'projects.select').map((each) => each.input)).toEqual([{ id: 'beta' }])
      expect(h.target.usePendingNote.getState().pending).toBeNull()
    })

    it('selects the Project whose root a registry Session names, then opens it read-only there', async () => {
      answers['notify.pending'] = () => ({ note: { sessionId: 'ext-2', projectRoot: '/Users/test/beta' } })
      const h = await mountOverlay()
      await vi.waitFor(() => expect(h.opened().opened['beta']).toEqual({ nodeId: 'session:ext-2', projectId: 'beta', external: { sessionId: 'ext-2' } }))
      expect(h.opened().view).toBe('session')
      expect(asked.filter((each) => each.channel === 'projects.select').map((each) => each.input)).toEqual([{ id: 'beta' }])
    })
  })

  it('in an open window, `notify.open` makes the overlay take the note from main and open its Session', async () => {
    answers['projects.list'] = () => PROJECTS
    let held: { sessionId: string; projectRoot: string | null } | null = null
    answers['notify.pending'] = () => {
      const note = held
      held = null
      return { note }
    }
    const h = await mountOverlay()
    await vi.waitFor(() => expect(asked.map((each) => each.channel)).toContain('projects.list'))
    expect(asked.filter((each) => each.channel === 'notify.pending')).toHaveLength(1)
    expect(h.opened().opened).toEqual({})
    // Main keeps the note, then signals; the signal itself names no Session.
    held = { sessionId: 'ext-1', projectRoot: '/Users/test/alpha' }
    act(() => handlers.get('notify.open')?.({}))
    await vi.waitFor(() => expect(h.opened().opened['alpha']).toEqual({ nodeId: 'session:ext-1', projectId: 'alpha', external: { sessionId: 'ext-1' } }))
    expect(asked.filter((each) => each.channel === 'notify.pending')).toHaveLength(2)
  })

  it('a signal for a note main no longer has (taken or expired) opens nothing', async () => {
    answers['projects.list'] = () => PROJECTS
    answers['notify.pending'] = () => ({ note: null })
    const h = await mountOverlay()
    await vi.waitFor(() => expect(asked.map((each) => each.channel)).toContain('projects.list'))
    act(() => handlers.get('notify.open')?.({}))
    await vi.waitFor(() => expect(asked.filter((each) => each.channel === 'notify.pending')).toHaveLength(2))
    await act(async () => {
      await Promise.resolve()
    })
    expect(h.target.usePendingNote.getState().pending).toBeNull()
    expect(h.opened().opened).toEqual({})
  })

  it('drops a note whose Session does not show up in time, so a later view opens nothing', async () => {
    answers['projects.list'] = () => PROJECTS
    answers['notify.pending'] = () => ({ note: null })
    const h = await mountOverlay()
    act(() => h.target.holdNote({ sessionId: 'sdk-late', projectRoot: null }, Date.now() - h.target.NOTE_WAIT_MS + 30))
    expect(h.target.usePendingNote.getState().pending?.note).toMatchObject({ sessionId: 'sdk-late' })
    await vi.waitFor(() => expect(h.target.usePendingNote.getState().pending).toBeNull())
    expect(handlers.has('sessions.changed')).toBe(true)
    act(() => handlers.get('sessions.changed')?.(nodeView({ nodeId: 'node-late', sessionId: 'sdk-late', sdkSessionId: 'sdk-late', state: 'busy', version: 2 })))
    await act(async () => {
      await Promise.resolve()
    })
    expect(h.opened().opened).toEqual({})
  })

  describe('a note of what worfy no longer has says so in a toast (worfy-polish ticket 485)', () => {
    const shownTexts = async () => (await import('../../src/renderer/toast/toasts')).toasts.getState().toasts.map((toast) => [toast.kind, toast.text])
    /** The overlay with a note whose wait ends in 30 ms. */
    async function waitedOut(note: Record<string, unknown>) {
      answers['notify.pending'] = () => ({ note: null })
      const h = await mountOverlay()
      act(() => h.target.holdNote(note as never, Date.now() - h.target.NOTE_WAIT_MS + 30))
      expect(await shownTexts()).toEqual([])
      await vi.waitFor(() => expect(h.target.usePendingNote.getState().pending).toBeNull())
      return h
    }

    it('a Session no Project of the window knows', async () => {
      answers['projects.list'] = () => PROJECTS
      const h = await waitedOut({ sessionId: 'sdk-gone', projectRoot: null })
      expect(await shownTexts()).toEqual([['info', 'The Session of this notification was not found. It may be closed or deleted.']])
      expect(h.opened().opened).toEqual({})
    })

    it('a Session from the registry whose Project is no longer in the list', async () => {
      answers['projects.list'] = () => PROJECTS
      await waitedOut({ sessionId: 'ext-gone', projectRoot: '/Users/test/gone' })
      expect(await shownTexts()).toEqual([['info', 'The Project of this notification is no longer in worfy.']])
    })

    it('the Projects never came: the toast does not call anything gone', async () => {
      await waitedOut({ sessionId: 'sdk-7', projectRoot: null })
      expect(await shownTexts()).toEqual([['error', 'The notification could not be opened: the list of Projects did not load.']])
    })

    it('a Session whose view arrives while the note waits opens with no toast', async () => {
      answers['projects.list'] = () => PROJECTS
      answers['notify.pending'] = () => ({ note: null })
      const h = await mountOverlay()
      vi.useFakeTimers()
      try {
        act(() => h.target.holdNote({ sessionId: 'sdk-7', projectRoot: null }))
        await act(async () => vi.advanceTimersByTimeAsync(h.target.NOTE_WAIT_MS - 1000))
        expect(handlers.has('sessions.changed')).toBe(true)
        expect(h.opened().view).toBe('canvas')
        act(() => handlers.get('sessions.changed')?.(nodeView({ state: 'busy' })))
        expect(h.opened().view).toBe('session')
        // Nor when the note's wait would have ended.
        await act(async () => vi.advanceTimersByTimeAsync(1000))
        expect(await shownTexts()).toEqual([])
      } finally {
        vi.useRealTimers()
      }
    })
  })

  describe('a note of a Linked machine', () => {
    const OF_A = { projects: [{ id: 'beta', name: 'beta', path: '/Users/test/beta', branch: 'main' }, { id: 'gamma', name: 'gamma', path: '/Users/test/gamma', branch: 'main' }], activeId: 'beta', revision: 3 }

    afterEach(() => {
      window.history.replaceState(null, '', '/')
      window.sessionStorage.clear()
    })

    /** Channels of the window's Machine go through `linked.invoke` in a window on a Linked machine. */
    function onLinkedMachine(machine: string, answer: Record<string, (input: unknown) => unknown>) {
      const reached: { machine: string; channel: string; input: unknown }[] = []
      answers['linked.invoke'] = (input) => {
        const call = input as { machine: string; channel: string; input: unknown }
        reached.push(call)
        const each = answer[call.channel]
        return each ? { ok: true, value: each(call.input) } : { ok: false, error: `no ${call.channel} on ${machine}` }
      }
      answers['linked.open'] = () => ({})
      return reached
    }

    it('in a window on this Machine, loads the window again on the Project of that Machine the Session is in, and carries the note across the load', async () => {
      answers['projects.list'] = () => PROJECTS
      // This Machine runs a Session of the same id: not the one the note is about.
      answers['sessions.views'] = () => ({ views: [nodeView({ sessionId: 'sdk-9', sdkSessionId: 'sdk-9', state: 'busy' })] })
      const reached = onLinkedMachine('machine-a', {
        'projects.list': () => OF_A,
        'sessions.views': (input) => ({ views: (input as { projectId: string }).projectId === 'gamma' ? [nodeView({ projectId: 'gamma', nodeId: 'node-g', sessionId: 'sdk-9', sdkSessionId: 'sdk-9', state: 'busy' })] : [] }),
      })
      answers['notify.pending'] = () => ({ note: { sessionId: 'sdk-9', projectRoot: null, machineId: 'machine-a' } })
      const { navigation } = await import('../../src/renderer/projects/useProjects')
      const loads: string[] = []
      navigation.load = (url) => loads.push(url)
      const h = await mountOverlay()
      await vi.waitFor(() => expect(loads).toHaveLength(1))
      expect(new URL(loads[0] ?? '').searchParams.get('machine')).toBe('machine-a')
      expect(new URL(loads[0] ?? '').searchParams.get('project')).toBe('gamma')
      expect(reached.every((each) => each.machine === 'machine-a')).toBe(true)
      // Nothing opened here, not even a Session of this Machine with the same id.
      expect(h.opened().opened).toEqual({})
      expect(h.target.usePendingNote.getState().pending).toBeNull()
      const carried = h.target.takeCarriedNote()
      expect(carried?.note).toEqual({ sessionId: 'sdk-9', projectRoot: null, machineId: 'machine-a' })
      // Taken once.
      expect(h.target.takeCarriedNote()).toBeNull()
    })

    it('a Session from the registry of that Machine: the window loads on its Project by root; unknown — on the Machine\'s active one', async () => {
      answers['projects.list'] = () => PROJECTS
      onLinkedMachine('machine-a', { 'projects.list': () => OF_A, 'sessions.views': () => ({ views: [] }) })
      const { projectOfNote } = await import('../../src/renderer/session/notification-target')
      expect(await projectOfNote({ sessionId: 'ext-1', projectRoot: '/Users/test/gamma', machineId: 'machine-a' }, 'machine-a')).toBe('gamma')
      expect(await projectOfNote({ sessionId: 'ext-1', projectRoot: '/Users/test/elsewhere', machineId: 'machine-a' }, 'machine-a')).toBe('beta')
      expect(await projectOfNote({ sessionId: 'orchestrator-1', projectRoot: null, machineId: 'machine-a' }, 'machine-a')).toBe('beta')
      answers['linked.invoke'] = () => ({ ok: false, error: 'projects.list: Mini is unreachable' })
      expect(await projectOfNote({ sessionId: 'sdk-9', projectRoot: null, machineId: 'machine-a' }, 'machine-a')).toBeNull()
    })

    // worfy-windows ticket 49: a Windows Machine lists git's `C:/…`, its notes carry path.resolve's `C:\…`.
    const OF_WINDOWS = {
      projects: [
        { id: 'beta', name: 'beta', path: 'C:/Users/test/beta', branch: 'main' },
        { id: 'gamma', name: 'gamma', path: 'C:/Users/test/gamma', branch: 'main' },
      ],
      activeId: 'beta',
      revision: 3,
    }

    it('a Session from the registry of a Windows Machine: its Project is found by a root spelled with `\\`', async () => {
      answers['projects.list'] = () => PROJECTS
      onLinkedMachine('machine-a', { 'projects.list': () => OF_WINDOWS, 'sessions.views': () => ({ views: [] }) })
      const { projectOfNote } = await import('../../src/renderer/session/notification-target')
      expect(await projectOfNote({ sessionId: 'ext-1', projectRoot: 'C:\\Users\\test\\gamma', machineId: 'machine-a' }, 'machine-a')).toBe('gamma')
      expect(await projectOfNote({ sessionId: 'ext-1', projectRoot: 'c:\\Users\\test\\gamma\\', machineId: 'machine-a' }, 'machine-a')).toBe('gamma')
      expect(await projectOfNote({ sessionId: 'ext-1', projectRoot: 'C:\\Users\\test\\gammas', machineId: 'machine-a' }, 'machine-a')).toBe('beta')
    })

    it('in a window on a Windows Machine, opens a registry Session of a Project other than the active one when the note spells its root with `\\`', async () => {
      window.history.replaceState(null, '', '/?machine=machine-a&project=beta')
      onLinkedMachine('machine-a', { 'projects.list': () => OF_WINDOWS, 'sessions.views': () => ({ views: [] }) })
      answers['notify.pending'] = () => ({ note: { sessionId: 'ext-1', projectRoot: 'C:\\Users\\test\\gamma', machineId: 'machine-a' } })
      const { navigation } = await import('../../src/renderer/projects/useProjects')
      navigation.replace = () => undefined
      navigation.load = () => {
        throw new Error('the window must not load again')
      }
      const h = await mountOverlay()
      await vi.waitFor(() => expect(h.opened()).toMatchObject({ view: 'session', opened: { gamma: { nodeId: 'session:ext-1', projectId: 'gamma', external: { sessionId: 'ext-1' } } } }))
      expect(asked).toContainEqual({ channel: 'linked.open', input: { machine: 'machine-a', projectId: 'gamma' } })
    })

    it('after the load on that Machine, looks for the Session in every Project of it and opens it with its Project', async () => {
      window.history.replaceState(null, '', '/?machine=machine-a')
      const view = nodeView({ projectId: 'gamma', nodeId: 'node-g', sessionId: 'sdk-9', sdkSessionId: 'sdk-9', state: 'busy' })
      const reached = onLinkedMachine('machine-a', {
        'projects.list': () => OF_A,
        'sessions.views': (input) => ({ views: (input as { projectId: string }).projectId === 'gamma' ? [view] : [] }),
      })
      answers['notify.pending'] = () => ({ note: null })
      const { carryNote } = await import('../../src/renderer/session/notification-target')
      carryNote({ note: { sessionId: 'sdk-9', projectRoot: null, machineId: 'machine-a' }, until: Date.now() + 5_000 })
      const { navigation } = await import('../../src/renderer/projects/useProjects')
      const replaced: string[] = []
      navigation.replace = (url) => replaced.push(url)
      navigation.load = () => {
        throw new Error('the window must not load again')
      }
      const h = await mountOverlay()
      await vi.waitFor(() => expect(h.opened()).toMatchObject({ view: 'session', opened: { gamma: { nodeId: 'node-g', projectId: 'gamma' } } }))
      // Every Project of A was asked for its views, through A.
      expect(reached.filter((each) => each.channel === 'sessions.views').map((each) => each.input)).toEqual(expect.arrayContaining([{ projectId: 'beta' }, { projectId: 'gamma' }]))
      expect(reached.every((each) => each.machine === 'machine-a')).toBe(true)
      // The window now shows gamma of A, as the sidebar would open it.
      expect(new URL(replaced.at(-1) ?? 'http://x/').searchParams.get('project')).toBe('gamma')
      expect(asked).toContainEqual({ channel: 'linked.open', input: { machine: 'machine-a', projectId: 'gamma' } })
    })

    it('a newer click while the Project of a Linked machine\'s note is looked up decides: the window stays and opens the newer one', async () => {
      answers['projects.list'] = () => PROJECTS
      answers['sessions.views'] = () => ({ views: [nodeView({ state: 'busy' })] })
      onLinkedMachine('machine-a', { 'projects.list': () => OF_A, 'sessions.views': () => ({ views: [] }) })
      // Machine A answers only when the test lets it.
      const bridge = (globalThis as { worfy?: WorfyBridge }).worfy as WorfyBridge
      const plain = bridge.invoke.bind(bridge)
      let release: () => void = () => undefined
      const released = new Promise<void>((done) => {
        release = done
      })
      let waiting = 0
      bridge.invoke = ((channel: string, input: unknown) => {
        if (channel !== 'linked.invoke') return plain(channel as never, input as never)
        waiting += 1
        return released.then(() => plain(channel as never, input as never))
      }) as never
      answers['notify.pending'] = () => ({ note: { sessionId: 'sdk-9', projectRoot: null, machineId: 'machine-a' } })
      const { navigation } = await import('../../src/renderer/projects/useProjects')
      const loads: string[] = []
      navigation.load = (url) => loads.push(url)
      const h = await mountOverlay()
      await vi.waitFor(() => expect(waiting).toBeGreaterThan(0))
      // The newer click is about a Session of this Machine: it opens here.
      act(() => h.target.holdNote({ sessionId: 'sdk-7', projectRoot: null }))
      await vi.waitFor(() => expect(h.opened().opened['alpha']).toEqual({ nodeId: 'node-7', projectId: 'alpha' }))
      release()
      await act(async () => {
        await new Promise((done) => setTimeout(done, 20))
      })
      expect(loads).toEqual([])
      expect(h.target.takeCarriedNote()).toBeNull()
    })

    it('a carried note that waited too long opens nothing after the load', async () => {
      window.history.replaceState(null, '', '/?machine=machine-a')
      onLinkedMachine('machine-a', { 'projects.list': () => OF_A, 'sessions.views': () => ({ views: [nodeView({ projectId: 'beta', state: 'busy' })] }) })
      answers['notify.pending'] = () => ({ note: null })
      const { carryNote } = await import('../../src/renderer/session/notification-target')
      carryNote({ note: { sessionId: 'sdk-7', projectRoot: null, machineId: 'machine-a' }, until: Date.now() - 1 })
      const h = await mountOverlay()
      await vi.waitFor(() => expect(asked.map((each) => each.channel)).toContain('notify.pending'))
      await act(async () => {
        await Promise.resolve()
      })
      expect(h.target.usePendingNote.getState().pending).toBeNull()
      expect(h.opened().opened).toEqual({})
    })

    it('a note of this Machine in a window on a Linked machine brings the window back to this Machine', async () => {
      window.history.replaceState(null, '', '/?machine=machine-a&project=beta')
      onLinkedMachine('machine-a', { 'projects.list': () => OF_A, 'sessions.views': () => ({ views: [nodeView({ projectId: 'beta', state: 'busy' })] }) })
      answers['notify.pending'] = () => ({ note: { sessionId: 'sdk-7', projectRoot: null } })
      const { navigation } = await import('../../src/renderer/projects/useProjects')
      const loads: string[] = []
      navigation.load = (url) => loads.push(url)
      const h = await mountOverlay()
      await vi.waitFor(() => expect(loads).toHaveLength(1))
      const url = new URL(loads[0] ?? '')
      expect(url.searchParams.get('machine')).toBeNull()
      expect(url.searchParams.get('project')).toBeNull()
      // A's Node runs a Session of the same id: it is not the one the note is about.
      expect(h.opened().opened).toEqual({})
      expect(h.target.takeCarriedNote()?.note).toEqual({ sessionId: 'sdk-7', projectRoot: null })
    })
  })

  describe('a note of a Linked machine\'s Ticket that waits (worfy-pipeline ticket 10)', () => {
    const OF_A = { projects: [{ id: 'beta', name: 'beta', path: '/Users/test/beta', branch: 'main' }, { id: 'gamma', name: 'gamma', path: '/Users/test/gamma', branch: 'main' }], activeId: 'beta', revision: 3 }
    const NOTE = { view: 'pipeline', projectId: 'gamma', machineId: 'machine-a', epic: 'worfy-link', num: 16 } as const

    it('in a window on this Machine, loads the window on that Machine at the Project of the note\'s id, and carries the note across the load', async () => {
      answers['projects.list'] = () => PROJECTS
      answers['notify.pending'] = () => ({ note: NOTE })
      answers['linked.invoke'] = () => ({ ok: false, error: 'the Project is named by id: Machine A is not asked' })
      const { navigation } = await import('../../src/renderer/projects/useProjects')
      const loads: string[] = []
      navigation.load = (url) => loads.push(url)
      const h = await mountOverlay()
      await vi.waitFor(() => expect(loads).toHaveLength(1))
      expect(new URL(loads[0] ?? '').searchParams.get('machine')).toBe('machine-a')
      expect(new URL(loads[0] ?? '').searchParams.get('project')).toBe('gamma')
      expect(asked.filter((each) => each.channel === 'linked.invoke')).toEqual([])
      expect(h.opened().view).not.toBe('pipeline')
      expect(h.target.takeCarriedNote()?.note).toEqual(NOTE)
    })

    it('after the load on that Machine, opens the Pipeline board of that Project there, found by id', async () => {
      window.history.replaceState(null, '', '/?machine=machine-a&project=beta')
      answers['linked.invoke'] = (input) => {
        const call = input as { channel: string }
        return call.channel === 'projects.list' ? { ok: true, value: OF_A } : { ok: false, error: `no ${call.channel}` }
      }
      answers['linked.open'] = () => ({})
      answers['notify.pending'] = () => ({ note: null })
      const { carryNote } = await import('../../src/renderer/session/notification-target')
      carryNote({ note: NOTE, until: Date.now() + 5_000 })
      const { navigation } = await import('../../src/renderer/projects/useProjects')
      navigation.replace = () => undefined
      navigation.load = () => {
        throw new Error('the window must not load again')
      }
      const h = await mountOverlay()
      await vi.waitFor(() => expect(h.opened().view).toBe('pipeline'))
      expect(asked).toContainEqual({ channel: 'linked.open', input: { machine: 'machine-a', projectId: 'gamma' } })
    })
  })

  it('a newer note replaces one still waiting; letting go of the old one keeps the new', async () => {
    const { dropNote, holdNote, usePendingNote } = await import('../../src/renderer/session/notification-target')
    holdNote({ sessionId: 'a', projectRoot: null })
    const first = usePendingNote.getState().pending
    holdNote({ sessionId: 'b', projectRoot: null })
    if (first !== null) dropNote(first)
    expect(usePendingNote.getState().pending?.note).toMatchObject({ sessionId: 'b' })
  })
})
