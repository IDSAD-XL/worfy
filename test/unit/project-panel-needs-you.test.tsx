// The section Needs you of the Project panel's tab Work (worfy-project-panel ticket 07; the spec's adviser decisions on
// the Asks; Q30, Q31, Q42, Q44, Q47). Above In work; no section without Asks; the number of Asks on the tab Work and on
// the strip. One Ask open, the others one line each. A Session's question and permission request are answered with its
// own card, by the channels the card always used, and the Ask goes once the hub's next list has it no more. An answer to
// a Ticket of Waits for you goes to the Orchestrator as a message — worfy's words, then the owner's unchanged — and
// reads «Sent», then «Not recorded yet» with Send again. «N PRs need you» and «N checks are ready» open their views. The
// Orchestrator's own Ask is one line that scrolls the conversation to its card, and no toast tells of a question while
// the panel stands open on Work. A read-only screen of a Linked machine sees the Asks and cannot answer them.
//
// Against a fake bridge: `asks.get` answers the list a test sets, `asks.changed` and `agent.event` are emitted by hand.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { Ask, AskList } from '../../src/shared/asks/asks'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { SessionNodeView } from '../../src/shared/ipc/sessions'
import { defaultAppSettings, type AppSettings } from '../../src/shared/settings/app-settings'
import type { WorkflowModel } from '../../src/shared/workflow/types'

const screenState = vi.hoisted(() => ({ readOnly: null as string | null, collapsed: false, model: undefined as WorkflowModel | undefined }))

const PROJECTS = { projects: [{ id: 'alpha', name: 'alpha', path: '/repos/alpha' }], activeId: 'alpha', revision: 1 }

vi.mock('../../src/renderer/projects/useProjects', async (original) => ({
  ...(await original<typeof import('../../src/renderer/projects/useProjects')>()),
  useReadOnly: () => screenState.readOnly,
  useProjects: () => PROJECTS,
  projectsNow: () => PROJECTS,
}))
vi.mock('../../src/renderer/projects/read-only-now', () => ({ readOnlyNow: () => screenState.readOnly, answerReadOnly: () => undefined }))
vi.mock('../../src/renderer/settings/useAppSettings', () => ({
  useAppSettings: (select?: (settings: AppSettings) => unknown) => {
    const settings: AppSettings = { ...defaultAppSettings(), projectPanel: { collapsed: screenState.collapsed } }
    return select ? select(settings) : settings
  },
  setAppSettings: () => Promise.resolve(undefined),
}))
vi.mock('../../src/renderer/workflow/useWorkflow', async (original) => ({
  ...(await original<typeof import('../../src/renderer/workflow/useWorkflow')>()),
  useWorkflow: () => ({ model: screenState.model, error: undefined }),
}))

const { ProjectPanel } = await import('../../src/renderer/project-panel/ProjectPanel')
const { NeedsYou } = await import('../../src/renderer/project-panel/NeedsYou')
const { WORK_SECTIONS } = await import('../../src/renderer/project-panel/work-sections')
const { useAskLists } = await import('../../src/renderer/project-panel/asks-store')
const { shownTabs } = await import('../../src/renderer/project-panel/tab')
const { openAsk, ticketAnswerMessage, RUN_GOES_ON } = await import('../../src/renderer/project-panel/needs-you')
const { useNavigation } = await import('../../src/renderer/session/navigation')
const { useSessionLogs } = await import('../../src/renderer/session/store')
const { acceptSessionNodeView } = await import('../../src/renderer/session/node-sessions')
const { acceptQuestionEvent } = await import('../../src/renderer/session/question-toast')
const { toasts } = await import('../../src/renderer/toast/toasts')

// ── fixtures ────────────────────────────────────────────────────────────────────────────────

const NOW = Date.parse('2026-12-05T12:00:00Z')
const HOUR = 3_600_000
const READ_ONLY = 'Studio gives this Machine read-only access'
/** The Orchestrator's live id, and the one Claude Code gave its files. */
const ORCHESTRATOR = 'orch-live'

function ask(overrides: Partial<Ask> & Pick<Ask, 'id' | 'kind' | 'verb' | 'target'>): Ask {
  return { title: overrides.id, text: `text of ${overrides.id}`, since: NOW - HOUR, answerHere: true, sent: null, ...overrides }
}

const question = (sessionId: string, requestId: string, text = 'Which database should the cache use?'): Ask =>
  ask({ id: `session:${sessionId}:request:${requestId}`, kind: 'session-question', verb: 'Answer', title: sessionId, text, target: { kind: 'session', sessionId, requestId } })
const permission = (sessionId: string, requestId: string): Ask =>
  ask({ id: `session:${sessionId}:request:${requestId}`, kind: 'permission', verb: 'Allow', title: sessionId, text: 'Bash: git push origin main', target: { kind: 'session', sessionId, requestId } })
const ticketAsk = (sent: Ask['sent'] = null): Ask =>
  ask({ id: 'ticket:worfy-memory/04:answer', kind: 'ticket', verb: 'Answer', title: '04: Keep the memory index', text: 'Which folder holds the index?', target: { kind: 'ticket', epic: 'worfy-memory', num: 4 }, sent })
const pullRequests = (count: number): Ask =>
  ask({ id: 'pull-requests', kind: 'pull-requests', verb: 'Review', title: 'Pull requests', text: `${count} PRs need you`, since: null, answerHere: false, target: { kind: 'view', view: 'pull-requests' } })
const checks = (count: number): Ask =>
  ask({ id: 'acceptance', kind: 'checks', verb: 'Accept', title: 'Acceptance', text: `${count} checks are ready`, since: null, answerHere: false, target: { kind: 'view', view: 'acceptance' } })

const DATABASE = {
  question: 'Which database should the cache use?',
  header: 'Database',
  multiSelect: false,
  options: [
    { label: 'Postgres', description: 'The server the app already runs', preview: null },
    { label: 'SQLite', description: 'A file next to the app', preview: null },
  ],
}
const questionRequest = (requestId: string): AgentEvent => ({ type: 'question_request', requestId, toolUseId: `toolu_${requestId}`, questions: [DATABASE] })
const permissionRequest = (requestId: string): AgentEvent => ({
  type: 'permission_request',
  requestId,
  toolName: 'Bash',
  toolUseId: `toolu_${requestId}`,
  input: { command: 'git push origin main' },
  title: null,
  description: 'Push the branch',
  blockedPath: null,
  subject: 'Bash',
  options: [
    { id: 'allow', label: 'Allow', kind: 'allow' },
    { id: 'always_allow', label: 'Always allow', kind: 'allow_always' },
    { id: 'deny', label: 'Deny', kind: 'deny' },
  ],
  suggestions: [],
})

const MODEL = {
  root: '/repos/alpha',
  epics: [{ epic: 'worfy-memory', hasSpec: true, hasMap: false, title: 'worfy-memory' }],
  tickets: [
    {
      epic: 'worfy-memory',
      num: 4,
      slug: 'index',
      title: '04: Keep the memory index',
      state: 'blocked',
      statusAt: '2026-12-05T10:00:00Z',
      blockedReason: 'Which folder holds the index: the data folder or the Project?',
      blockedBy: [],
      manual: [],
    },
  ],
} as unknown as WorkflowModel

// ── the fake bridge ─────────────────────────────────────────────────────────────────────────

const asked: { channel: string; input: unknown }[] = []
const handlers = new Map<string, ((payload: unknown) => void)[]>()
let answers: Record<string, (input: unknown) => unknown>
let list: AskList
let revision = 10

const listOf = (asks: Ask[]): AskList => ({ projectId: 'alpha', revision: (revision += 1), asks })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  asked.length = 0
  // The handlers stay: the window subscribes to asks.changed and agent.event once (asks-store.ts, session/store.ts).
  screenState.readOnly = null
  screenState.collapsed = false
  screenState.model = MODEL
  list = listOf([])
  answers = {
    'asks.get': () => list,
    'asks.answerSent': () => undefined,
    'agent.send': () => undefined,
    'agent.answerQuestion': () => ({ answered: true }),
    'agent.permission': () => ({ answered: true }),
    'agent.requests': () => ({ requests: [] }),
    'autopilot.state': () => ({ projectId: 'alpha', revision: 1, epic: null, status: 'stopped' }),
    'layout.get': () => ({
      projectId: 'alpha',
      layout: { nodes: [{ id: 'node-2', kind: 'session', x: 0, y: 0, w: 300, h: 200, hidden: false, locked: false, pinned: false, tags: [], data: { sessionId: 's-2', name: 'Release notes' } }], viewport: { x: 0, y: 0, zoom: 1 } },
      revision: 1,
    }),
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: unknown) => {
      asked.push({ channel, input })
      const answer = answers[channel]
      return Promise.resolve(answer ? { ok: true, value: answer(input) } : { ok: false, error: `no ${channel}` })
    },
    on: (channel: string, handler: (payload: unknown) => void) => {
      handlers.set(channel, [...(handlers.get(channel) ?? []), handler])
      return handlers.size
    },
    off: () => undefined,
  } as unknown as WorfyBridge
  useAskLists.setState({ byProject: {} })
  useSessionLogs.setState({ logs: {} })
  shownTabs.setState({ byProject: {} })
  useNavigation.setState({ view: 'session', opened: {}, offCanvas: {} })
  toasts.setState({ toasts: [] })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const emit = (channel: string, payload: unknown) =>
  act(() => {
    for (const handler of handlers.get(channel) ?? []) handler(payload)
  })

async function settle() {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
  })
}

async function mount(asks: Ask[]) {
  list = listOf(asks)
  render(<ProjectPanel blocks={[]} projectId="alpha" nodeId="orch" sessionId={ORCHESTRATOR} claudeSessionId="orch-claude" workSections={[{ id: 'needs-you', Component: NeedsYou }]} />)
  await settle()
}

async function click(element: HTMLElement) {
  await act(async () => {
    fireEvent.click(element)
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
  })
}

const section = () => screen.queryByTestId('needs-you')
const lines = () => screen.getAllByTestId('needs-you-ask')
const lineOf = (id: string) => lines().find((each) => each.getAttribute('data-ask') === id)!
const sent = (channel: string) => asked.filter((each) => each.channel === channel).map((each) => each.input)

// ── the rules apart from React ──────────────────────────────────────────────────────────────

describe('which Ask stands open, and the message an answer to a Ticket sends', () => {
  const ids = new Set([ORCHESTRATOR])

  it('the first that opens in place and is not «Sent»; the one chosen while it is in the list; never the Orchestrator\'s own or a line that leads to a view', () => {
    const asks = [question(ORCHESTRATOR, 'q-0'), ticketAsk({ at: NOW, state: 'sent' }), permission('s-2', 'req-1'), pullRequests(2)]
    expect(openAsk(asks, ids, null)).toBe('session:s-2:request:req-1')
    expect(openAsk(asks, ids, 'ticket:worfy-memory/04:answer')).toBe('ticket:worfy-memory/04:answer')
    expect(openAsk(asks, ids, 'gone')).toBe('session:s-2:request:req-1')
    expect(openAsk([question(ORCHESTRATOR, 'q-0'), pullRequests(2)], ids, null)).toBeNull()
  })

  it('worfy\'s words — the Ticket, its Blocked reason, write it in and set it open — then the owner\'s words unchanged; during a Run, not in this Wave', () => {
    const ticket = { epic: 'worfy-memory', num: 4, title: '04: Keep the memory index', blockedReason: 'Which folder?' }
    const words = '  The data folder.\n\nNever the Project.  '
    expect(ticketAnswerMessage(ticket, words, false)).toBe(
      'The owner answers Ticket worfy-memory 04 «04: Keep the memory index», which waits for them.\n' +
        'Its Blocked reason: Which folder?\n' +
        'Write this answer into the Ticket and set the Ticket back to open.\n\n' +
        "The owner's words:\n" +
        words,
    )
    expect(ticketAnswerMessage(ticket, words, true)).toContain('Write this answer into the Ticket and set the Ticket back to open.\nAn Autopilot run goes on: do not start this Ticket in this Wave.\n\n')
    expect(ticketAnswerMessage({ ...ticket, blockedReason: null }, 'x', false)).toContain('Its Blocked reason: none given')
  })
})

// ── the section ─────────────────────────────────────────────────────────────────────────────

describe('Needs you in the Project panel', () => {
  it('stands above Results and In work on the tab Work', () => {
    expect(WORK_SECTIONS.map((each) => each.id)).toEqual(['needs-you', 'results', 'in-work'])
  })

  it('no Asks: no section, no number on the tab', async () => {
    await mount([])
    expect(section()).toBeNull()
    expect(screen.getByRole('tab', { name: 'Work' })).toBeTruthy()
    expect(screen.queryByTestId('project-panel-need-you')).toBeNull()
  })

  it('one Ask stands open, the others are one line each; a line opens its Ask in place of the one open; the number on the tab Work', async () => {
    await mount([question('s-1', 'q-1'), permission('s-2', 'req-1'), pullRequests(2)])
    expect(section()).not.toBeNull()
    expect(within(section()!).getByRole('heading', { name: /Needs you/ }).textContent).toBe('Needs you 3')
    expect(screen.getByRole('tab', { name: 'Work, 3 need you' })).toBeTruthy()
    expect(lines().map((each) => each.getAttribute('data-open'))).toEqual(['true', 'false', 'false'])
    const [first, second, third] = lines().map((each) => within(each).getAllByRole('button')[0]!)
    expect(first!.getAttribute('aria-expanded')).toBe('true')
    expect(second!.getAttribute('aria-expanded')).toBe('false')
    // A line that leads to a view does not open in place.
    expect(third!.getAttribute('aria-expanded')).toBeNull()
    // A Session is named by its Node.
    expect(second!.textContent).toContain('Release notes')

    await click(second!)
    expect(lines().map((each) => each.getAttribute('data-open'))).toEqual(['false', 'true', 'false'])
    expect(within(lineOf('session:s-2:request:req-1')).getByRole('region', { name: 'Allow: Release notes' })).toBeTruthy()

    // The Asks answered elsewhere: the hub's next list has none, and the section goes.
    emit('asks.changed', listOf([]))
    expect(section()).toBeNull()
    // A late answer to asks.get with a smaller revision does not bring them back.
    emit('asks.changed', { ...listOf([pullRequests(2)]), revision: 1 })
    expect(section()).toBeNull()
  })

  it('a folded panel shows the number on its strip, and says it to a screen reader', async () => {
    screenState.collapsed = true
    await mount([question('s-1', 'q-1'), pullRequests(2)])
    expect(screen.getByTestId('project-panel-strip-need-you').textContent).toBe('2')
    expect(screen.getByRole('button', { name: 'Show the Project panel' }).getAttribute('aria-description')).toBe('2 need you')
  })
})

describe('Answer and Allow: the Session\'s own card, by its own channels', () => {
  it('a question: an option goes to that Session by agent.answerQuestion, then the Ask goes', async () => {
    answers['agent.requests'] = () => ({ requests: [questionRequest('q-1')] })
    await mount([question('s-1', 'q-1'), pullRequests(1)])
    // The window had not seen the request go out: main is asked for it, and the card is drawn.
    expect(sent('agent.requests')).toEqual([{ sessionId: 's-1' }])
    const card = within(section()!).getByTestId('question-card')
    expect(within(card).getByTestId('question-text').textContent).toBe('Which database should the cache use?')
    await click(within(card).getAllByTestId('question-option')[1]!)
    await click(within(card).getByTestId('question-submit'))
    expect(sent('agent.answerQuestion')).toEqual([{ sessionId: 's-1', requestId: 'q-1', answers: [{ selected: ['SQLite'], other: null }] }])

    emit('asks.changed', listOf([pullRequests(1)]))
    expect(lines().map((each) => each.getAttribute('data-ask'))).toEqual(['pull-requests'])
  })

  it('a question: «Other» goes in the owner\'s words', async () => {
    answers['agent.requests'] = () => ({ requests: [questionRequest('q-1')] })
    await mount([question('s-1', 'q-1')])
    const card = within(section()!).getByTestId('question-card')
    fireEvent.change(within(card).getByTestId('question-other'), { target: { value: 'Redis, as the other services' } })
    await click(within(card).getByTestId('question-submit'))
    expect(sent('agent.answerQuestion')).toEqual([{ sessionId: 's-1', requestId: 'q-1', answers: [{ selected: [], other: 'Redis, as the other services' }] }])
  })

  it.each([
    ['permission-allow', 'allow'],
    ['permission-deny', 'deny'],
  ])('a permission request: the command whole, and %s goes to that Session by agent.permission', async (button, decision) => {
    answers['agent.requests'] = () => ({ requests: [permissionRequest('req-1')] })
    await mount([permission('s-2', 'req-1')])
    const card = within(section()!).getByTestId('permission-card')
    expect(within(card).getByTestId('permission-input').textContent).toBe('git push origin main')
    expect(within(card).getAllByRole('button').map((each) => each.textContent)).toEqual(['Allow', 'Always allow', 'Deny'])
    await click(within(card).getByTestId(button))
    expect(sent('agent.permission')).toEqual([{ sessionId: 's-2', requestId: 'req-1', decision }])

    emit('asks.changed', listOf([]))
    expect(section()).toBeNull()
  })
})

describe('Answer to a Ticket of Waits for you', () => {
  async function answer(words: string) {
    const area = screen.getByTestId('ticket-answer-field')
    fireEvent.change(area, { target: { value: words } })
    await click(screen.getByTestId('ticket-answer-send'))
  }

  it('goes to the Orchestrator as a message: worfy\'s words with the Ticket and its Blocked reason, then the owner\'s unchanged; the hub keeps «Sent»', async () => {
    await mount([ticketAsk()])
    const body = within(lineOf('ticket:worfy-memory/04:answer')).getByTestId('ticket-answer')
    expect(body.textContent).toContain('Blocked reason: Which folder holds the index: the data folder or the Project?')
    expect(screen.queryByTestId('ticket-answer-run')).toBeNull()
    const words = 'The data folder —\nnever the Project.'
    await answer(words)
    expect(sent('agent.send')).toEqual([
      {
        sessionId: ORCHESTRATOR,
        attachments: [],
        text:
          'The owner answers Ticket worfy-memory 04 «04: Keep the memory index», which waits for them.\n' +
          'Its Blocked reason: Which folder holds the index: the data folder or the Project?\n' +
          'Write this answer into the Ticket and set the Ticket back to open.\n\n' +
          "The owner's words:\n" +
          words,
      },
    ])
    expect(sent('asks.answerSent')).toEqual([{ projectId: 'alpha', epic: 'worfy-memory', num: 4 }])
    expect(screen.getByTestId('ticket-answer-sent').getAttribute('data-state')).toBe('sent')
    expect(screen.queryByTestId('ticket-answer-field')).toBeNull()

    // The hub's list: «Sent», out of the number on the tab.
    emit('asks.changed', listOf([ticketAsk({ at: NOW, state: 'sent' }), pullRequests(1)]))
    expect(within(lineOf('ticket:worfy-memory/04:answer')).getAllByRole('button')[0]!.textContent).toContain('Sent')
    expect(screen.getByRole('tab', { name: 'Work, 1 need you' })).toBeTruthy()

    // 24 hours later without a change of the Ticket: «Not recorded yet», and Send again opens the field.
    emit('asks.changed', listOf([ticketAsk({ at: NOW - 25 * HOUR, state: 'not-recorded' }), pullRequests(1)]))
    expect(screen.getByRole('tab', { name: 'Work, 2 need you' })).toBeTruthy()
    const mark = screen.getByTestId('ticket-answer-sent')
    expect(mark.getAttribute('data-state')).toBe('not-recorded')
    expect(mark.textContent).toContain('Not recorded yet')
    // The actions of Needs you are text links (worfy-polish ticket 221).
    expect(within(mark).getByRole('button', { name: 'Send again' }).classList.contains('w-link')).toBe(true)
    await click(within(mark).getByRole('button', { name: 'Send again' }))
    await answer('Again: the data folder.')
    expect(sent('agent.send')).toHaveLength(2)
    expect(sent('asks.answerSent')).toHaveLength(2)
  })

  it('during a Run: the line under the field, and the message asks not to start the Ticket in this Wave', async () => {
    answers['autopilot.state'] = () => ({ projectId: 'alpha', revision: 3, epic: 'worfy-memory', status: 'running' })
    await mount([ticketAsk()])
    expect(screen.getByTestId('ticket-answer-run').textContent).toBe(RUN_GOES_ON)
    expect(RUN_GOES_ON).toBe('Autopilot runs: your answer waits in its queue and changes the run')
    await answer('The data folder.')
    const [message] = sent('agent.send') as { text: string }[]
    expect(message!.text).toContain('An Autopilot run goes on: do not start this Ticket in this Wave.')
    expect(message!.text.endsWith("The owner's words:\nThe data folder.")).toBe(true)
  })

  it('a refused message is said, and nothing reads «Sent»', async () => {
    delete answers['agent.send']
    await mount([ticketAsk()])
    await answer('The data folder.')
    expect(screen.getByRole('alert').textContent).toBe('The answer did not go: no agent.send')
    expect(sent('asks.answerSent')).toEqual([])
    expect(screen.queryByTestId('ticket-answer-sent')).toBeNull()
  })

  it('the «Sent» of this window holds only until the hub\'s next list: a list without the mark brings the field back (review round 1)', async () => {
    await mount([ticketAsk()])
    await answer('The data folder.')
    expect(screen.getByTestId('ticket-answer-sent').getAttribute('data-state')).toBe('sent')
    // The Orchestrator recorded the answer and the Ticket waits for the owner again: the hub's list has no mark.
    emit('asks.changed', listOf([{ ...ticketAsk(null), text: 'And which file name?' }]))
    expect(screen.queryByTestId('ticket-answer-sent')).toBeNull()
    expect(screen.getByTestId('ticket-answer-field')).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Work, 1 need you' })).toBeTruthy()
  })

  it('a hub list with the same Ask and no mark also ends the window\'s own «Sent»', async () => {
    await mount([ticketAsk()])
    await answer('The data folder.')
    emit('asks.changed', listOf([ticketAsk(null)]))
    expect(screen.queryByTestId('ticket-answer-sent')).toBeNull()
  })

  it('a refused «Sent» record is said, and the Ask does not read «Sent»', async () => {
    delete answers['asks.answerSent']
    await mount([ticketAsk()])
    await answer('The data folder.')
    expect(sent('agent.send')).toHaveLength(1)
    expect(screen.getByRole('alert').textContent).toBe('The answer went to the Orchestrator, but «Sent» was not kept: no asks.answerSent')
    expect(screen.queryByTestId('ticket-answer-sent')).toBeNull()
  })
})

describe('Review and Accept lead to their views', () => {
  it('«N PRs need you» opens Pull requests, «N checks are ready» opens Acceptance', async () => {
    await mount([pullRequests(2), checks(3)])
    expect(lines().map((each) => each.getAttribute('data-open'))).toEqual(['false', 'false'])
    await click(within(lineOf('pull-requests')).getByRole('button', { name: /^Review: Pull requests\. 2 PRs need you/ }))
    expect(useNavigation.getState().view).toBe('pull-requests')
    await click(within(lineOf('acceptance')).getByRole('button', { name: /^Accept: Acceptance\. 3 checks are ready/ }))
    expect(useNavigation.getState().view).toBe('acceptance')
  })
})

describe("the Orchestrator's own Ask, and the toast", () => {
  it('is one line, never a second card; a click scrolls the conversation to its card and puts the focus there', async () => {
    const conversation = document.createElement('div')
    conversation.innerHTML = '<div data-testid="question-card" data-request-id="q-9"><button type="button">Postgres</button></div>'
    document.body.append(conversation)
    const card = conversation.firstElementChild as HTMLElement
    const scrolled = vi.fn()
    card.scrollIntoView = scrolled
    try {
      await mount([question(ORCHESTRATOR, 'q-9'), pullRequests(1)])
      const line = within(lineOf(`session:${ORCHESTRATOR}:request:q-9`)).getAllByRole('button')[0]!
      expect(line.textContent).toContain('Orchestrator')
      expect(line.getAttribute('aria-expanded')).toBeNull()
      expect(within(section()!).queryByTestId('question-card')).toBeNull()
      await click(line)
      expect(scrolled).toHaveBeenCalledWith({ block: 'center' })
      expect(document.activeElement).toBe(card.querySelector('button'))
    } finally {
      conversation.remove()
    }
  })

  it('no toast of a question of the Project while its panel stands open on Work; on another tab, the toast as before', async () => {
    acceptSessionNodeView({ projectId: 'alpha', nodeId: 'node-2', vendor: 'claude', sessionId: 's-2', sdkSessionId: 's-2', state: 'needs_permission', error: null, cwd: '/repos/alpha', model: null, version: 1 } as SessionNodeView)
    await mount([])
    act(() => acceptQuestionEvent({ sessionId: 's-2', event: questionRequest('q-2') }))
    expect(toasts.getState().toasts).toEqual([])

    await click(screen.getByRole('tab', { name: 'Context' }))
    act(() => acceptQuestionEvent({ sessionId: 's-2', event: questionRequest('q-3') }))
    expect(toasts.getState().toasts.map((each) => each.key)).toEqual(['question:q-3'])
  })

  it('a question of another Project still gives its toast while this panel stands open on Work (review round 1)', async () => {
    acceptSessionNodeView({ projectId: 'beta', nodeId: 'node-9', vendor: 'claude', sessionId: 's-9', sdkSessionId: 's-9', state: 'needs_permission', error: null, cwd: '/repos/beta', model: null, version: 1 } as SessionNodeView)
    await mount([])
    act(() => acceptQuestionEvent({ sessionId: 's-9', event: questionRequest('q-9') }))
    expect(toasts.getState().toasts.map((each) => each.key)).toEqual(['question:q-9'])
  })

  it('a panel folded into the strip does not hide the toast: the question is not in sight there (review round 1)', async () => {
    screenState.collapsed = true
    acceptSessionNodeView({ projectId: 'alpha', nodeId: 'node-2', vendor: 'claude', sessionId: 's-2', sdkSessionId: 's-2', state: 'needs_permission', error: null, cwd: '/repos/alpha', model: null, version: 1 } as SessionNodeView)
    await mount([])
    expect(screen.getByTestId('project-panel-strip')).toBeTruthy()
    act(() => acceptQuestionEvent({ sessionId: 's-2', event: questionRequest('q-4') }))
    expect(toasts.getState().toasts.map((each) => each.key)).toEqual(['question:q-4'])
  })

  it('an Ask of the Orchestrator without a request (its Session in error) leads to the Orchestrator, which main starts again (review round 1)', async () => {
    answers['orchestrator.open'] = () => ({})
    useNavigation.setState({ view: 'canvas', opened: {}, offCanvas: {} })
    const failed = ask({ id: `session:${ORCHESTRATOR}:error`, kind: 'session-error', verb: 'Resume', title: ORCHESTRATOR, text: 'The Session stopped with an error', target: { kind: 'session', sessionId: ORCHESTRATOR } })
    await mount([failed])
    const line = within(lineOf(failed.id)).getAllByRole('button')[0]!
    expect(line.getAttribute('aria-expanded')).toBeNull()
    await click(line)
    expect(sent('orchestrator.open')).toEqual([{ projectId: 'alpha' }])
    expect(useNavigation.getState().view).toBe('session')
  })
})

describe('a read-only screen of a Linked machine', () => {
  it('sees the Asks; every answer is inactive and says why, and nothing goes', async () => {
    screenState.readOnly = READ_ONLY
    answers['agent.requests'] = () => ({ requests: [questionRequest('q-1')] })
    await mount([question('s-1', 'q-1'), ticketAsk()])
    expect(lines()).toHaveLength(2)
    const card = within(section()!).getByTestId('question-card')
    const submit = within(card).getByTestId('question-submit')
    await click(within(card).getAllByTestId('question-option')[0]!)
    await click(submit)
    expect(submit.getAttribute('aria-disabled')).toBe('true')
    expect(submit.getAttribute('aria-description')).toBe(READ_ONLY)
    expect(sent('agent.answerQuestion')).toEqual([])

    await click(within(lineOf('ticket:worfy-memory/04:answer')).getAllByRole('button')[0]!)
    const field = screen.getByTestId('ticket-answer-field') as HTMLTextAreaElement
    expect(field.readOnly).toBe(true)
    expect(field.title).toBe(READ_ONLY)
    const send = screen.getByTestId('ticket-answer-send')
    expect(send.getAttribute('aria-description')).toBe(READ_ONLY)
    await click(send)
    expect(sent('agent.send')).toEqual([])
    expect(sent('asks.answerSent')).toEqual([])
  })
})
