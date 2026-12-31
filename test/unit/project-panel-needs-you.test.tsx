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
import type { AcceptanceItemRow } from '../../src/shared/ipc/acceptance'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { SessionNodeView } from '../../src/shared/ipc/sessions'
import { defaultAppSettings, type AppSettings } from '../../src/shared/settings/app-settings'
import type { WorkflowModel } from '../../src/shared/workflow/types'
import type { NeedsYouActions } from '../../src/renderer/project-panel/needs-you-actions'
import type { WorkSectionProps } from '../../src/renderer/project-panel/work-sections'

const screenState = vi.hoisted(() => ({ readOnly: null as string | null, collapsed: false, model: undefined as WorkflowModel | undefined, unconfirmed: false }))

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
  useWorkflow: () => ({ model: screenState.model, error: undefined, ...(screenState.unconfirmed ? { unconfirmed: true } : {}) }),
}))

const { ProjectPanel } = await import('../../src/renderer/project-panel/ProjectPanel')
const { NeedsYou, NeedsYouList } = await import('../../src/renderer/project-panel/NeedsYou')
const { AskProblem } = await import('../../src/renderer/project-panel/AskProblem')
const { NOT_MASKED_THERE } = await import('../../src/shared/masking/unreadable')
const { WORK_SECTIONS } = await import('../../src/renderer/project-panel/work-sections')
const { useAskLists } = await import('../../src/renderer/project-panel/asks-store')
const { useAskDrafts } = await import('../../src/renderer/project-panel/ask-drafts')
const { shownTabs } = await import('../../src/renderer/project-panel/tab')
const { actionTarget, openAsk, ticketDetails, RUN_GOES_ON } = await import('../../src/renderer/project-panel/needs-you')
const { ticketActionDoneMessage, ticketAnswerMessage } = await import('../../src/shared/chat/ticket-answer')
const { Waiting } = await import('../../src/renderer/project-panel/Waiting')
const { useNavigation } = await import('../../src/renderer/session/navigation')
const { useSessionLogs } = await import('../../src/renderer/session/store')
const { acceptSessionNodeView } = await import('../../src/renderer/session/node-sessions')
const { acceptQuestionEvent } = await import('../../src/renderer/session/question-toast')
const { toasts } = await import('../../src/renderer/toast/toasts')
const { useHabitAsks } = await import('../../src/renderer/session/habits-asks')

// ── fixtures ────────────────────────────────────────────────────────────────────────────────

const NOW = Date.parse('2026-12-05T12:00:00Z')
const HOUR = 3_600_000
const READ_ONLY = 'Studio gives this Machine read-only access'
/** The Orchestrator's live id, and the one Claude Code gave its files. */
const ORCHESTRATOR = 'orch-live'
/** What an answer to a Ticket asks for too: the last check may have passed before it, and that Pass closed nothing. */
const CLOSE =
  'Then, if the Ticket has no `PR:` and no `Branch:` line, every item of its done section is ticked, its blockers are done and this asks for no more work, close it with `ticket done`: no merge will.'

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
/** What a channel refuses with, instead of its answer. */
let refusals: Record<string, string>
let list: AskList
let revision = 10

const listOf = (asks: Ask[]): AskList => ({ projectId: 'alpha', revision: (revision += 1), asks })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  asked.length = 0
  refusals = {}
  // The handlers stay: the window subscribes to asks.changed and agent.event once (asks-store.ts, session/store.ts).
  screenState.readOnly = null
  screenState.collapsed = false
  screenState.model = MODEL
  screenState.unconfirmed = false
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
      const refused = refusals[channel]
      if (refused !== undefined) return Promise.resolve({ ok: false, error: refused })
      return Promise.resolve(answer ? { ok: true, value: answer(input) } : { ok: false, error: `no ${channel}` })
    },
    on: (channel: string, handler: (payload: unknown) => void) => {
      handlers.set(channel, [...(handlers.get(channel) ?? []), handler])
      return handlers.size
    },
    off: () => undefined,
  } as unknown as WorfyBridge
  useAskLists.setState({ byProject: {} })
  useAskDrafts.setState({ byProject: {}, picks: {} })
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
        `Write this answer into the Ticket and set the Ticket back to open.\n${CLOSE}\n\n` +
        "The owner's words:\n" +
        words,
    )
    expect(ticketAnswerMessage(ticket, words, true)).toContain(`Write this answer into the Ticket and set the Ticket back to open.\n${CLOSE}\nAn Autopilot run goes on: do not start this Ticket in this Wave.\n\n`)
    expect(ticketAnswerMessage({ ...ticket, blockedReason: null }, 'x', false)).toContain('Its Blocked reason: none given')
  })
})

// ── the section ─────────────────────────────────────────────────────────────────────────────

describe('Needs you in the Project panel', () => {
  it('stands above Results and In work on the tab Work', () => {
    expect(WORK_SECTIONS.map((each) => each.id)).toEqual(['needs-you', 'results', 'in-work', 'waiting'])
  })

  it('no Asks: no section, no number on the tab', async () => {
    await mount([])
    expect(section()).toBeNull()
    expect(screen.getByRole('tab', { name: 'Work' })).toBeTruthy()
    expect(screen.queryByTestId('project-panel-need-you')).toBeNull()
  })

  it('names a Session by its Node, else by the title main gives, else by the beginning of its id, as with a worfy of before (worfy-mobile ticket 02)', async () => {
    const own = { ...permission('s-2', 'r2'), title: 'Release notes, as main had it' }
    const titled = { ...permission('7c1d2e3f-aaaa', 'r3'), title: 'Tidy up the build output' }
    await mount([pullRequests(1), own, titled, permission('0123456789abcdef', 'r4')])
    const named = [own, titled, permission('0123456789abcdef', 'r4')].map(({ id }) => within(lineOf(id)).getAllByRole('button')[0]!.textContent)
    expect(named).toEqual([expect.stringContaining('Release notes'), expect.stringContaining('Tidy up the build output'), expect.stringContaining('Session 01234567')])
    expect(named[0]).not.toContain('as main had it')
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

  it('a Ticket with a question and a check has its Question and the line of the checks, both counted; the answer takes the Question alone out (worfy-polish ticket 565)', async () => {
    const asked = { ...ticketAsk(), form: 'question' as const, text: 'Which folder?' }
    await mount([asked, checks(1)])
    expect(within(section()!).getByRole('heading', { name: /Needs you/ }).textContent).toBe('Needs you 2')
    expect(screen.getByRole('tab', { name: 'Work, 2 need you' })).toBeTruthy()
    expect(lines().map((each) => [each.getAttribute('data-kind'), within(each).getAllByRole('button')[0]!.querySelector('.w-needs-you__verb')?.textContent])).toEqual([
      ['ticket', 'Question'],
      ['checks', 'Accept'],
    ])
    emit('asks.changed', listOf([{ ...asked, sent: { at: NOW, state: 'sent' } }, checks(1)]))
    expect(screen.getByRole('tab', { name: 'Work, 1 need you' })).toBeTruthy()
    expect(lines()).toHaveLength(2)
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

  // worfy-profile-proposal ticket 05: the Ask of a proposed Profile change is the Session's permission request;
  // its line is the request's title (requestOf of src/main/asks/sources.ts), its body the proposal's own card.
  const PROPOSAL_TITLE = 'Agent proposes workflow.ci_check = ci-ok'
  const proposalRequest: AgentEvent = {
    type: 'permission_request',
    requestId: 'req-p',
    toolName: 'profile_propose',
    toolUseId: null,
    input: { field: 'workflow.ci_check', current: null, proposed: 'ci-ok', reason: 'land waits for ci-ok' },
    title: PROPOSAL_TITLE,
    description: 'land waits for ci-ok',
    blockedPath: null,
    subject: 'worfy:profile-change',
    options: [
      { id: 'allow', label: 'Accept', kind: 'allow' },
      { id: 'deny', label: 'Decline', kind: 'deny' },
    ],
    suggestions: [],
  }

  it('a proposed Profile change: its line, the same card with the field, Now and Proposed, and Accept goes by agent.permission', async () => {
    const title = PROPOSAL_TITLE
    answers['agent.requests'] = () => ({ requests: [proposalRequest] })
    await mount([{ ...permission('s-2', 'req-p'), text: title }])
    expect(within(lineOf('session:s-2:request:req-p')).getByRole('button', { name: `Allow: Release notes. ${title}` })).toBeTruthy()
    const card = within(section()!).getByTestId('permission-card')
    expect(within(card).getByText('Profile change proposed')).toBeTruthy()
    expect(within(card).getByRole('definition', { name: 'Field' }).textContent).toBe('workflow.ci_check')
    expect(within(card).getByRole('definition', { name: 'Now' }).textContent).toBe('null')
    expect(within(card).getByRole('definition', { name: 'Proposed' }).textContent).toBe('"ci-ok"')
    expect(within(card).getAllByRole('button').map((each) => each.textContent)).toEqual(['Accept', 'Decline'])
    await click(within(card).getByRole('button', { name: 'Accept' }))
    expect(sent('agent.permission')).toEqual([{ sessionId: 's-2', requestId: 'req-p', decision: 'allow' }])
  })

  it('a proposed Profile change accepted in Needs you: the Session\'s own card says «Accepted» and offers no answer', async () => {
    answers['agent.requests'] = () => ({ requests: [proposalRequest] })
    const { Transcript } = await import('../../src/renderer/session/Transcript')
    const { useSessionLog } = await import('../../src/renderer/session/store')
    function SessionCard() {
      const log = useSessionLog('s-2')
      return (
        <div data-testid="session-transcript">
          <Transcript events={log.events} sessionId="s-2" />
        </div>
      )
    }
    render(<SessionCard />)
    await mount([{ ...permission('s-2', 'req-p'), text: PROPOSAL_TITLE }])
    const sessionCard = () => within(screen.getByTestId('session-transcript')).getByTestId('permission-card')
    expect(within(sessionCard()).getAllByRole('button').map((each) => each.textContent)).toEqual(['Accept', 'Decline'])
    await click(within(within(section()!).getByTestId('permission-card')).getByRole('button', { name: 'Accept' }))
    // main resolves the request on the Session's gate and tells every window.
    emit('agent.event', { sessionId: 's-2', event: { type: 'permission_resolved', requestId: 'req-p', decision: 'allow' } })
    expect(within(sessionCard()).getByTestId('permission-resolution').textContent).toBe('Accepted')
    expect(within(sessionCard()).queryAllByRole('button')).toEqual([])
  })

  it('a Session with two open requests: the line of the second draws the second one\'s card, and Allow answers that request', async () => {
    answers['agent.requests'] = () => ({
      requests: [
        { ...permissionRequest('r1'), input: { command: 'ls' } },
        { ...permissionRequest('r2'), input: { command: 'rm -rf build' } },
      ],
    })
    await mount([permission('s-2', 'r2')])
    const card = within(section()!).getByTestId('permission-card')
    expect(within(card).getByTestId('permission-input').textContent).toBe('rm -rf build')
    await click(within(card).getByTestId('permission-allow'))
    expect(sent('agent.permission')).toEqual([{ sessionId: 's-2', requestId: 'r2', decision: 'allow' }])
  })

  // worfy-polish ticket 518.
  it('main refuses to say what is asked: the Ask says why it has no buttons, and has them once main answers', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: NOW })
    refusals['agent.requests'] = 'agent.requests: Mini is unreachable'
    answers['agent.requests'] = () => ({ requests: [permissionRequest('req-1')] })
    await mount([permission('s-2', 'req-1')])
    expect(screen.getByRole('alert').textContent).toBe('worfy could not read what the Session asks, so there are no buttons yet. It is trying again.')
    expect(within(section()!).queryByTestId('permission-card')).toBeNull()
    refusals = {}
    await act(() => vi.advanceTimersByTimeAsync(1000))
    expect(within(section()!).getByTestId('permission-allow')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('Answer to a Ticket of Waits for you', () => {
  async function answer(words: string) {
    const area = screen.getByTestId('ticket-answer-field')
    fireEvent.change(area, { target: { value: words } })
    await click(screen.getByTestId('ticket-answer-send'))
  }

  it('waits while the Ticket is as an earlier visit of the Project left it; the field takes the words meanwhile (worfy-polish ticket 506)', async () => {
    screenState.unconfirmed = true
    await mount([ticketAsk()])
    await answer('The data folder')
    const send = screen.getByTestId('ticket-answer-send')
    expect(send.getAttribute('aria-disabled')).toBe('true')
    expect(send.getAttribute('data-kit-hint')).toBe('Reading the Tickets again…')
    expect(sent('agent.send')).toEqual([])
    expect((screen.getByTestId('ticket-answer-field') as HTMLTextAreaElement).value).toBe('The data folder')
  })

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
          `Write this answer into the Ticket and set the Ticket back to open.\n${CLOSE}\n\n` +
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

  // worfy-polish ticket 319.
  it.each(['agent.send: Mini is unreachable', 'agent.send: Mini did not answer in time'])('the link lost the answer («%s»): the line does not say it did not go, the words stay, and nothing reads «Sent»', async (error) => {
    refusals['agent.send'] = error
    await mount([ticketAsk()])
    await answer('The data folder.')
    expect(screen.getByRole('alert').textContent).toBe('May have been sent: check the transcript before sending again')
    expect((screen.getByTestId('ticket-answer-field') as HTMLTextAreaElement).value).toBe('The data folder.')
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

// worfy-polish ticket 428.
describe('an answer Masking could not check (worfy-polish ticket 459)', () => {
  const REFUSED = 'Not sent: worfy could not read the Masking settings of the Project: settings.json was damaged. Check Masking in Project settings and press Save'
  const UNMASKED = { masking: { override: { level: 'off', mode: 'mask' } } }
  const asIs = () => screen.queryByTestId('needs-you-send-as-is')
  /** `agent.send` refuses until the message goes unmasked. */
  const refuseMasked = (): void => {
    refusals['agent.send'] = REFUSED
  }
  const type = (words: string) => fireEvent.change(screen.getByTestId('ticket-answer-field'), { target: { value: words } })

  it('has «Send as is» beside the reason, which sends the same message unmasked', async () => {
    refuseMasked()
    await mount([ticketAsk()])
    expect(asIs()).toBeNull()
    type('The data folder.')
    await click(screen.getByTestId('ticket-answer-send'))
    expect(screen.getByRole('alert').textContent).toBe(`The answer did not go: ${REFUSED} Send as is`)
    expect(sent('asks.answerSent')).toEqual([])
    delete refusals['agent.send']
    await click(asIs()!)
    const [first, second] = sent('agent.send') as object[]
    expect(first).not.toHaveProperty('masking')
    expect(second).toEqual({ ...first, ...UNMASKED })
    expect(screen.getByTestId('ticket-answer-sent').getAttribute('data-state')).toBe('sent')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('sends the words as they stand by then, and nothing without words', async () => {
    refuseMasked()
    await mount([ticketAsk()])
    type('The data folder.')
    await click(screen.getByTestId('ticket-answer-send'))
    type('')
    expect(asIs()).toBeNull()
    type('The Project.')
    await click(asIs()!)
    const messages = sent('agent.send') as { text: string }[]
    expect(messages[1]!.text.endsWith("The owner's words:\nThe Project.")).toBe(true)
  })

  it('sends the option that was chosen, and «Done», not the words of the field; once these change, the words', async () => {
    refuseMasked()
    screenState.model = { ...MODEL, tickets: [{ ...MODEL.tickets[0]!, question: 'Which folder?', options: ['The data folder', 'The Project'], waits: 'owner' }] } as unknown as WorkflowModel
    await mount([{ ...ticketAsk(), form: 'question', text: 'Which folder?' }])
    type('a note not sent')
    await click(screen.getAllByTestId('ticket-option')[1]!)
    await click(asIs()!)
    const [first, second] = sent('agent.send') as { text: string }[]
    expect(second).toEqual({ ...first, ...UNMASKED })
    expect(second!.text).toContain('The Project')
    expect(second!.text).not.toContain('a note not sent')
    type('my own words')
    await click(asIs()!)
    expect((sent('agent.send') as { text: string }[])[2]!.text).toContain('my own words')

    cleanup()
    screenState.model = { ...MODEL, tickets: [{ ...MODEL.tickets[0]!, action: 'Pass item 2', waits: 'owner' }] } as unknown as WorkflowModel
    useAskDrafts.setState({ byProject: {}, picks: {} })
    asked.length = 0
    await mount([{ ...ticketAsk(), form: 'action', text: 'Pass item 2' }])
    await click(screen.getByRole('button', { name: 'Done' }))
    await click(asIs()!)
    const done = sent('agent.send') as object[]
    expect(done).toHaveLength(2)
    expect(done[1]).toEqual({ ...done[0], ...UNMASKED })
  })

  it('has it for no other refusal', async () => {
    refusals['agent.send'] = 'The Session is closed'
    await mount([ticketAsk()])
    type('The data folder.')
    await click(screen.getByTestId('ticket-answer-send'))
    expect(screen.getByRole('alert').textContent).toBe('The answer did not go: The Session is closed')
    expect(asIs()).toBeNull()
  })

  it('has none in a window of a Linked machine, whose message main never sends unmasked: the reason says where to', () => {
    window.history.replaceState(null, '', '/?machine=machine-a')
    try {
      render(<AskProblem problem={`The answer did not go: ${NOT_MASKED_THERE}`} asIs={() => undefined} />)
      expect(screen.getByRole('alert').textContent).toBe(`The answer did not go: ${NOT_MASKED_THERE}`)
      expect(NOT_MASKED_THERE).toContain('In worfy on the Machine of the Project it can be sent as is')
      expect(asIs()).toBeNull()
    } finally {
      window.history.replaceState(null, '', '/')
    }
  })

  it('the question of a Session has it on its card here too', async () => {
    refusals['agent.answerQuestion'] = REFUSED
    answers['agent.requests'] = () => ({ requests: [questionRequest('q-1')] })
    await mount([question('s-1', 'q-1')])
    const card = within(section()!).getByTestId('question-card')
    fireEvent.change(within(card).getByTestId('question-other'), { target: { value: 'ask Kestrel' } })
    await click(within(card).getByTestId('question-submit'))
    delete refusals['agent.answerQuestion']
    await click(within(card).getByTestId('question-send-as-is'))
    expect(sent('agent.answerQuestion')).toEqual([
      { sessionId: 's-1', requestId: 'q-1', answers: [{ selected: [], other: 'ask Kestrel' }] },
      { sessionId: 's-1', requestId: 'q-1', answers: [{ selected: [], other: 'ask Kestrel' }], asIs: true },
    ])
  })
})

describe('the Ask the person is at stays, and so does what they typed', () => {
  const TICKET = 'ticket:worfy-memory/04:answer'
  const WORDS = 'The data folder of the Project, never the repository.'
  const field = () => screen.queryByTestId('ticket-answer-field') as HTMLTextAreaElement | null
  const lineButton = (id: string) => within(lineOf(id)).getAllByRole('button')[0]!
  const openOne = () => lines().find((each) => each.getAttribute('data-open') === 'true')?.getAttribute('data-ask')
  const next = async (asks: Ask[]) => {
    emit('asks.changed', listOf(asks))
    await settle()
  }
  const questions = (...ids: string[]) => {
    answers['agent.requests'] = (input) => ({ requests: ids.filter((id) => id === `q-${(input as { sessionId: string }).sessionId}`).map(questionRequest) })
  }
  /** A key on what has the focus. Space on a focused button is its click in a browser; jsdom does not make it, so the test does. */
  const press = async (key: string) => {
    const target = document.activeElement as HTMLElement
    await act(async () => void fireEvent.keyDown(target, { key }))
    if (key === ' ' && target instanceof HTMLButtonElement) await click(target)
  }
  const restOfTheSentence = async () => {
    for (const key of ['a', 'n', 'd', ' ', '1', 'Enter']) await press(key)
    await settle()
  }

  it('the focus alone, without a click on the line, holds the Ask open: two Asks that come one after the other are lines', async () => {
    questions('q-s-1', 'q-s-3')
    await mount([ticketAsk()])
    act(() => field()!.focus())
    await next([question('s-1', 'q-s-1'), ticketAsk()])
    expect(openOne()).toBe(TICKET)
    fireEvent.change(field()!, { target: { value: WORDS } })
    await next([question('s-3', 'q-s-3'), question('s-1', 'q-s-1'), ticketAsk()])
    expect(openOne()).toBe(TICKET)
    expect(field()!.value).toBe(WORDS)
    expect(document.activeElement).toBe(field())
    await restOfTheSentence()
    expect(sent('agent.answerQuestion')).toEqual([])
  })

  it('the focus on the line of the open Ask holds it too; an input without the focus as well; the focus on a folded line opens nothing', async () => {
    await mount([ticketAsk()])
    act(() => lineButton(TICKET).focus())
    await next([question('s-1', 'q-s-1'), ticketAsk()])
    expect(openOne()).toBe(TICKET)
    act(() => lineButton('session:s-1:request:q-s-1').focus())
    expect(openOne()).toBe(TICKET)
    cleanup()
    useAskDrafts.setState({ byProject: {}, picks: {} })
    await mount([ticketAsk()])
    fireEvent.change(field()!, { target: { value: WORDS } })
    await next([question('s-1', 'q-s-1'), ticketAsk()])
    expect(openOne()).toBe(TICKET)
  })

  it('an Ask nobody is at gives way to a question that comes first, as before', async () => {
    await mount([ticketAsk()])
    await next([question('s-1', 'q-s-1'), ticketAsk()])
    expect(openOne()).toBe('session:s-1:request:q-s-1')
  })

  it('the words stay while another Ask stands open, and go with their Ask', async () => {
    await mount([ticketAsk(), permission('s-2', 'req-1')])
    fireEvent.change(field()!, { target: { value: WORDS } })
    await click(lineButton('session:s-2:request:req-1'))
    expect(field()).toBeNull()
    await click(lineButton(TICKET))
    expect(field()!.value).toBe(WORDS)

    await next([permission('s-2', 'req-1')])
    // The same Ticket asks again: a new Ask, neither chosen nor filled in.
    await next([permission('s-2', 'req-1'), ticketAsk()])
    expect(openOne()).toBe('session:s-2:request:req-1')
    await click(lineButton(TICKET))
    expect(field()!.value).toBe('')
  })

  // worfy-polish ticket 461.
  it('«May have been sent» stays with the words while another Ask stands open, goes with the next send, and with its Ask', async () => {
    const MAYBE = 'May have been sent: check the transcript before sending again'
    const alert = () => screen.queryByRole('alert')?.textContent
    const foldAndOpen = async () => {
      await click(lineButton('session:s-2:request:req-1'))
      expect(alert()).toBeUndefined()
      await click(lineButton(TICKET))
    }
    refusals['agent.send'] = 'agent.send: Mini is unreachable'
    const answer = async () => {
      fireEvent.change(field()!, { target: { value: WORDS } })
      await click(screen.getByRole('button', { name: 'Send' }))
    }
    await mount([ticketAsk(), permission('s-2', 'req-1')])
    await answer()
    expect(alert()).toBe(MAYBE)
    await foldAndOpen()
    expect(field()!.value).toBe(WORDS)
    expect(alert()).toBe(MAYBE)

    // Gone with its Ask: the same Ticket that asks again is a new Ask.
    await next([permission('s-2', 'req-1')])
    await next([permission('s-2', 'req-1'), ticketAsk()])
    await click(lineButton(TICKET))
    expect(alert()).toBeUndefined()

    await answer()
    expect(alert()).toBe(MAYBE)
    delete refusals['agent.send']
    await click(screen.getByRole('button', { name: 'Send' }))
    await foldAndOpen()
    expect(alert()).toBeUndefined()
  })

  it('«Other» and the options picked in a question stay too, and are what Submit sends', async () => {
    questions('q-s-1')
    await mount([question('s-1', 'q-s-1'), ticketAsk()])
    fireEvent.change(screen.getByTestId('question-other'), { target: { value: 'Redis' } })
    await click(lineButton(TICKET))
    expect(screen.queryByTestId('question-card')).toBeNull()
    await click(lineButton('session:s-1:request:q-s-1'))
    expect((screen.getByTestId('question-other') as HTMLInputElement).value).toBe('Redis')
    await click(screen.getByTestId('question-submit'))
    expect(sent('agent.answerQuestion')).toEqual([{ sessionId: 's-1', requestId: 'q-s-1', answers: [{ selected: [], other: 'Redis' }] }])
  })

  it('an Ask closed elsewhere while the person is in it: the next question opens without the focus, and the keys answer nothing', async () => {
    questions('q-s-1', 'q-s-3')
    await mount([question('s-1', 'q-s-1'), question('s-3', 'q-s-3')])
    act(() => screen.getByTestId('question-other').focus())
    await next([question('s-3', 'q-s-3')])
    expect(within(lineOf('session:s-3:request:q-s-3')).getByTestId('question-card')).toBeTruthy()
    expect(document.activeElement).toBe(document.body)
    await restOfTheSentence()
    expect(sent('agent.answerQuestion')).toEqual([])
  })

  it('a question that comes into an empty Needs you while nothing has the focus takes it, as before', async () => {
    questions('q-s-1')
    await mount([pullRequests(1)])
    await next([question('s-1', 'q-s-1'), pullRequests(1)])
    expect(document.activeElement).toBe(screen.getAllByTestId('question-option')[0])
  })

  it('another Project and back: each keeps its own words and its own open Ask, also for Asks of one id', async () => {
    const other: AskList = { projectId: 'beta', revision: 5, asks: [permission('s-9', 'req-9'), ticketAsk()] }
    list = listOf([permission('s-2', 'req-1'), ticketAsk()])
    answers['asks.get'] = (input) => ((input as { projectId: string }).projectId === 'beta' ? other : list)
    const panel = (projectId: string) => (
      <ProjectPanel blocks={[]} projectId={projectId} nodeId="orch" sessionId={ORCHESTRATOR} claudeSessionId="orch-claude" workSections={[{ id: 'needs-you', Component: NeedsYou }]} />
    )
    const { rerender } = render(panel('alpha'))
    await settle()
    await click(lineButton(TICKET))
    fireEvent.change(field()!, { target: { value: WORDS } })
    rerender(panel('beta'))
    await settle()
    expect(openOne()).toBe('session:s-9:request:req-9')
    await click(lineButton(TICKET))
    expect(field()!.value).toBe('')
    fireEvent.change(field()!, { target: { value: 'of beta' } })
    rerender(panel('alpha'))
    await settle()
    expect(openOne()).toBe(TICKET)
    expect(field()!.value).toBe(WORDS)
    rerender(panel('beta'))
    await settle()
    expect(field()!.value).toBe('of beta')
  })

  it('the tab Context and back: the words are in the field', async () => {
    await mount([permission('s-2', 'req-1'), ticketAsk()])
    await click(lineButton(TICKET))
    fireEvent.change(field()!, { target: { value: WORDS } })
    await click(screen.getByRole('tab', { name: 'Context' }))
    expect(field()).toBeNull()
    await click(screen.getByRole('tab', { name: 'Work, 2 need you' }))
    expect(field()!.value).toBe(WORDS)
  })

  it('the details of a Work section and back: the words and the open Ask are there', async () => {
    list = listOf([permission('s-2', 'req-1'), ticketAsk()])
    const Row = ({ openDetail }: WorkSectionProps) => (
      <button type="button" onClick={() => openDetail({ title: 'A Ticket', body: null })}>
        Details of a row
      </button>
    )
    const sections = [
      { id: 'needs-you', Component: NeedsYou },
      { id: 'row', Component: Row },
    ]
    render(<ProjectPanel blocks={[]} projectId="alpha" nodeId="orch" sessionId={ORCHESTRATOR} claudeSessionId="orch-claude" workSections={sections} />)
    await settle()
    await click(lineButton(TICKET))
    fireEvent.change(field()!, { target: { value: WORDS } })
    await click(screen.getByRole('button', { name: 'Details of a row' }))
    expect(section()).toBeNull()
    await click(screen.getByRole('button', { name: 'Back to Work' }))
    expect(openOne()).toBe(TICKET)
    expect(field()!.value).toBe(WORDS)
  })

  it('a list that comes late, older than the one shown, drops neither the words nor the choice', async () => {
    await mount([permission('s-2', 'req-1'), ticketAsk()])
    await click(lineButton(TICKET))
    fireEvent.change(field()!, { target: { value: WORDS } })
    emit('asks.changed', { ...listOf([permission('s-2', 'req-1')]), revision: 1 })
    await settle()
    expect(openOne()).toBe(TICKET)
    expect(field()!.value).toBe(WORDS)
  })

  it('an answer on its way when another Ask is opened: back at it, Send and the options wait, and one message goes; a refusal frees the field with the words', async () => {
    let finish: (() => void)[] = []
    const bridge = (globalThis as unknown as { worfy: { invoke: (channel: string, input: unknown) => Promise<unknown> } }).worfy
    const plain = bridge.invoke
    let result: unknown = { ok: false, error: 'The Session is closed' }
    bridge.invoke = (channel, input) => (channel !== 'agent.send' ? plain(channel, input) : (asked.push({ channel, input }), new Promise((resolve) => finish.push(() => resolve(result)))))
    await mount([permission('s-2', 'req-1'), ticketAsk()])
    await click(lineButton(TICKET))
    fireEvent.change(field()!, { target: { value: WORDS } })
    const away = async () => {
      await click(screen.getByTestId('ticket-answer-send'))
      await click(lineButton('session:s-2:request:req-1'))
      await click(lineButton(TICKET))
    }
    const ends = async () => {
      for (const each of finish) each()
      finish = []
      await settle()
    }
    await away()
    expect((screen.getByTestId('ticket-answer-send') as HTMLButtonElement).disabled).toBe(true)
    expect(field()!.disabled).toBe(true)
    await click(screen.getByTestId('ticket-answer-send'))
    expect(sent('agent.send')).toHaveLength(1)
    await ends()
    expect(field()!.disabled).toBe(false)
    expect(field()!.value).toBe(WORDS)

    result = { ok: true, value: undefined }
    await away()
    await ends()
    expect(sent('agent.send')).toHaveLength(2)
    expect(field()!.value).toBe('')
    expect(field()!.disabled).toBe(false)
  })

  // worfy-polish ticket 461.
  it.each<[string, Ask[][], boolean]>([
    ['told once the Ticket asked again', [[permission('s-2', 'req-1')], [permission('s-2', 'req-1'), ticketAsk()]], false],
    ['told once another question took its place in one list', [[permission('s-2', 'req-1'), { ...ticketAsk(), text: 'And which file name?' }]], false],
    ['told while the same question stands, over a list that changed elsewhere', [[permission('s-2', 'req-1'), ticketAsk()]], true],
  ])('a lost answer is said under its own question only: %s', async (_when, lists, said) => {
    let lose = (): void => undefined
    const bridge = (globalThis as unknown as { worfy: { invoke: (channel: string, input: unknown) => Promise<unknown> } }).worfy
    const plain = bridge.invoke
    bridge.invoke = (channel, input) => (channel !== 'agent.send' ? plain(channel, input) : new Promise((resolve) => (lose = () => resolve({ ok: false, error: 'agent.send: Mini did not answer in time' }))))
    await mount([ticketAsk()])
    fireEvent.change(field()!, { target: { value: WORDS } })
    await click(screen.getByTestId('ticket-answer-send'))
    for (const asks of lists) await next(asks)
    if (field() === null) await click(lineButton(TICKET))
    lose()
    await settle()
    expect(field()).not.toBeNull()
    expect(screen.queryByRole('alert')?.textContent).toBe(said ? 'May have been sent: check the transcript before sending again' : undefined)
  })

  it('a lost answer told after its Ask went is not shown under the next Ask of the same Ticket', async () => {
    let lose = (): void => undefined
    const bridge = (globalThis as unknown as { worfy: { invoke: (channel: string, input: unknown) => Promise<unknown> } }).worfy
    const plain = bridge.invoke
    bridge.invoke = (channel, input) => (channel !== 'agent.send' ? plain(channel, input) : new Promise((resolve) => (lose = () => resolve({ ok: false, error: 'agent.send: Mini did not answer in time' }))))
    await mount([ticketAsk()])
    fireEvent.change(field()!, { target: { value: WORDS } })
    await click(screen.getByTestId('ticket-answer-send'))
    await next([permission('s-2', 'req-1')])
    lose()
    await settle()
    await next([permission('s-2', 'req-1'), ticketAsk()])
    await click(lineButton(TICKET))
    expect(field()!.value).toBe('')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('an answer that went is kept no more, and once the hub says «Sent» the next Ask opens, without the focus', async () => {
    questions('q-s-1')
    await mount([ticketAsk()])
    act(() => field()!.focus())
    fireEvent.change(field()!, { target: { value: WORDS } })
    await next([question('s-1', 'q-s-1'), ticketAsk()])
    await click(screen.getByTestId('ticket-answer-send'))
    expect(screen.getByTestId('ticket-answer-sent')).toBeTruthy()
    await next([question('s-1', 'q-s-1'), ticketAsk({ at: NOW, state: 'sent' })])
    expect(openOne()).toBe('session:s-1:request:q-s-1')
    expect(document.activeElement?.closest('[data-testid="question-card"]') ?? null).toBeNull()
    // A click on the line of the Sent one opens it, and the hub's next list leaves it open.
    await click(lineButton(TICKET))
    await next([question('s-1', 'q-s-1'), ticketAsk({ at: NOW, state: 'sent' }), pullRequests(1)])
    expect(openOne()).toBe(TICKET)
    await next([question('s-1', 'q-s-1'), ticketAsk({ at: NOW - 25 * HOUR, state: 'not-recorded' })])
    await click(screen.getByRole('button', { name: 'Send again' }))
    expect(field()!.value).toBe('')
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

  it('«N checks are ready» opens Acceptance on the first check of this Project that waits, not on one of another Project or one Sent (worfy-polish ticket 543)', async () => {
    const { useAcceptanceStore, rowKey } = await import('../../src/renderer/acceptance/useAcceptance')
    const row = (projectId: string, num: number, sent: AcceptanceItemRow['sent'] = null): AcceptanceItemRow => ({
      kind: 'item',
      ticket: { projectId, projectName: projectId, epic: 'worfy-memory', num, title: `ticket ${num}`, state: 'done', pr: null, blockedReason: null },
      item: { index: 1, text: `Check ${num}`, checked: false, manual: true, needs: null, evidence: [], errors: [], line: 9, state: 'not-verified', reason: 'no evidence' },
      prepared: [],
      sent,
      stable: null,
    })
    const other = row('aardvark', 1)
    const rows = [other, row('alpha', 2, { verdict: 'pass', at: new Date(NOW).toISOString(), state: 'sent' }), row('alpha', 3), row('alpha', 4), row('alpha', 5)]
    const sentHere = { [rowKey(rows[2]!)]: 'pass' as const }
    const before = useAcceptanceStore.getState()
    const ready = (open: boolean) => useAcceptanceStore.setState({ state: { groups: [{ group: 'ready', rows }] }, selected: rowKey(other), sentHere, open: { ...before.open, ready: open } })
    const go = async (): Promise<void> => {
      await click(within(lineOf('acceptance')).getByRole('button', { name: /^Accept: Acceptance\./ }))
    }
    try {
      await mount([pullRequests(2), checks(2)])
      ready(false)
      await go()
      expect(useNavigation.getState().view).toBe('acceptance')
      expect(useAcceptanceStore.getState().selected).toBe(rowKey(rows[3]!))
      expect(useAcceptanceStore.getState().open.ready).toBe(true)
      // With no check of the Project in this window's queue, the view opens as it stands.
      useNavigation.setState({ view: 'canvas' })
      rows.splice(1)
      ready(true)
      await go()
      expect(useNavigation.getState().view).toBe('acceptance')
      expect(useAcceptanceStore.getState().selected).toBe(rowKey(other))
    } finally {
      useAcceptanceStore.setState(before)
    }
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

// worfy-polish ticket 299: the question comes with placeholders; this window shows the values, as the Session's chat does.
describe('a round of questions a Session waits with (worfy-live-blocks ticket 06)', () => {
  const round = (sessionId: string): Ask =>
    ask({ id: `session:${sessionId}:poll`, kind: 'session-question', verb: 'Answer', title: sessionId, text: '2 questions: Storage, Retries', target: { kind: 'session', sessionId }, answerHere: false })
  const product = ask({ id: 'session:s-3:product', kind: 'product-session', verb: 'Answer', title: 's-3', text: 'Pricing: 2 questions: Storage, Retries', target: { kind: 'session', sessionId: 's-3' }, answerHere: false })
  const failed = ask({ id: 'session:s-4:error', kind: 'session-error', verb: 'Resume', title: 's-4', target: { kind: 'session', sessionId: 's-4' }, answerHere: false })

  it('is one line that opens the Session on its poll, the Orchestrator and a Product Session too', async () => {
    const led: string[] = []
    const actions = { showPoll: (id: string) => void led.push(`poll ${id}`), openSession: (id: string) => void led.push(`open ${id}`), openOrchestrator: () => void led.push('open the Orchestrator') } as unknown as NeedsYouActions
    // A Product Session that waits with no round has no poll to look for in its history.
    const plain = { ...product, id: 'session:s-5:product', text: 'Pricing: I have 2 questions: may we begin?', target: { kind: 'session' as const, sessionId: 's-5' } }
    const asks = [round('s-2'), round(ORCHESTRATOR), product, plain, failed]
    render(<NeedsYouList projectId="alpha" asks={asks} revision={1} orchestrator={ORCHESTRATOR} orchestratorIds={new Set([ORCHESTRATOR])} actions={actions} />)
    await settle()
    for (const { id } of asks) {
      const line = within(lineOf(id)).getAllByRole('button')[0]!
      expect(line.getAttribute('aria-expanded')).toBeNull()
      await click(line)
    }
    expect(led).toEqual(['poll s-2', 'open s-2', `poll ${ORCHESTRATOR}`, 'open the Orchestrator', 'poll s-3', 'open s-3', 'open s-5', 'open s-4'])
    expect(lineOf(round('s-2').id).textContent).toMatch(/Answer.*2 questions: Storage, Retries/)
  })

  it('opens on a read-only screen of a Linked machine too: the poll says there why nothing can be answered', async () => {
    screenState.readOnly = READ_ONLY
    useNavigation.setState({ view: 'canvas', opened: {}, offCanvas: {} })
    await mount([round('s-2')])
    await click(within(lineOf(round('s-2').id)).getAllByRole('button')[0]!)
    expect(useNavigation.getState()).toMatchObject({ view: 'session', opened: { alpha: { projectId: 'alpha' } } })
  })
})

describe('a question with masked values', () => {
  const HOST = 'db.example.com'
  const EMAIL = 'anna.made-up@example.com'
  const TEXT = 'Who may read ‹HOST_1›?'
  const MASKED = { ...DATABASE, question: TEXT, header: '‹HOST_1›', options: [{ label: 'All of ‹HOST_1›', description: '', preview: null }, DATABASE.options[1]!] }
  const request = (requestId: string): AgentEvent => ({ type: 'question_request', requestId, toolUseId: `toolu_${requestId}`, questions: [MASKED] })
  const values = (element: HTMLElement) => within(element).queryAllByTestId('masked-value').map((each) => [each.textContent, each.title])
  const drafts = () => sent('habits.propose')

  beforeEach(() => {
    answers['agent.requests'] = () => ({ requests: [request('q-1')] })
    answers['agent.maskingInput'] = () => ({ settings: null, values: { '‹HOST_1›': HOST, '‹EMAIL_1›': EMAIL } })
    answers['habits.propose'] = () => ({ text: 'Send it to ‹EMAIL_1› about ‹HOST_1›.' })
  })
  afterEach(() => {
    window.history.replaceState(null, '', '/')
    useHabitAsks.setState({ projects: {}, drafts: [] })
  })

  it('shows them on its card and on the line of one not open, each with its name in the tooltip, and answers with the label as the agent wrote it', async () => {
    await mount([question('s-1', 'q-1', TEXT), question(ORCHESTRATOR, 'q-2', TEXT)])
    const card = within(section()!).getByTestId('question-card')
    expect(within(card).getByTestId('question-text').textContent).toBe(`Who may read ${HOST}?`)
    expect(values(card)).toEqual([[HOST, '‹HOST_1›'], [HOST, '‹HOST_1›'], [HOST, '‹HOST_1›']])
    const line = lineOf(`session:${ORCHESTRATOR}:request:q-2`)
    expect(values(line)).toEqual([[HOST, '‹HOST_1›']])
    expect(within(line).getByRole('button').getAttribute('aria-label')).toBe(`Answer: Orchestrator. Who may read ${HOST}?`)
    expect(sent('agent.maskingInput')).toEqual([{ sessionId: 's-1' }, { sessionId: ORCHESTRATOR }])
    await click(within(card).getAllByTestId('question-option')[0]!)
    await click(within(card).getByTestId('question-submit'))
    expect(sent('agent.answerQuestion')).toEqual([{ sessionId: 's-1', requestId: 'q-1', answers: [{ selected: ['All of ‹HOST_1›'], other: null }] }])
  })

  it('without the request yet, the text of the Ask shows them too; a question without a placeholder asks for no table', async () => {
    answers['agent.requests'] = () => ({ requests: [] })
    await mount([question('s-1', 'q-1', TEXT), question('s-3', 'q-3')])
    expect(within(lineOf('session:s-1:request:q-1')).getByRole('region').textContent).toBe(`Who may read ${HOST}?`)
    expect(sent('agent.maskingInput')).toEqual([{ sessionId: 's-1' }])
  })

  it('a draft of a Habit gets the words the owner typed, and main the names alone', async () => {
    act(() => useHabitAsks.setState({ projects: { alpha: 1 } }))
    await mount([question('s-1', 'q-1', TEXT)])
    emit('agent.event', { sessionId: 's-1', event: { type: 'question_resolved', requestId: 'q-1', outcome: 'answered', answers: { [TEXT]: 'mail ‹EMAIL_1›' } } })
    await settle()
    const card = within(section()!).getByTestId('question-card')
    expect(within(card).getByTestId('question-answer-text').textContent).toBe(`mail ${EMAIL}`)
    await click(within(card).getByTestId('dont-ask-again'))
    expect(drafts()).toEqual([{ question: TEXT, answer: 'mail ‹EMAIL_1›' }])
    // The name the agent wrote stays, as in the chat.
    expect(useHabitAsks.getState().drafts.map((each) => each.text)).toEqual([`Send it to ${EMAIL} about ‹HOST_1›.`])
  })

  it('a question without a placeholder answered with a masked value shows it: the table is asked for then', async () => {
    answers['agent.requests'] = () => ({ requests: [questionRequest('q-1')] })
    await mount([question('s-1', 'q-1')])
    expect(sent('agent.maskingInput')).toEqual([])
    emit('agent.event', { sessionId: 's-1', event: { type: 'question_resolved', requestId: 'q-1', outcome: 'answered', answers: { [DATABASE.question]: 'ask ‹EMAIL_1›' } } })
    await settle()
    expect(within(section()!).getByTestId('question-answer-text').textContent).toBe(`ask ${EMAIL}`)
  })

  it('in a window of a Linked machine keeps the names and asks for no table', async () => {
    window.history.replaceState(null, '', '/?machine=machine-a')
    const asks = [question('s-1', 'q-1', TEXT), question(ORCHESTRATOR, 'q-2', TEXT)]
    useSessionLogs.setState({ logs: {} })
    emit('agent.event', { sessionId: 's-1', event: request('q-1') })
    render(<NeedsYouList projectId="alpha" asks={asks} revision={1} orchestrator={ORCHESTRATOR} orchestratorIds={new Set([ORCHESTRATOR])} actions={{} as NeedsYouActions} />)
    await settle()
    expect(within(screen.getByTestId('question-card')).getByTestId('question-text').textContent).toBe(TEXT)
    expect(lineOf(`session:${ORCHESTRATOR}:request:q-2`).textContent).toContain(TEXT)
    expect(values(section()!)).toEqual([])
    expect(JSON.stringify(asked)).not.toContain('agent.masking')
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

// ── Question, Action and Waiting (worfy-polish ticket 220) ─────────────────────────────────

describe('a Ticket that waits: Question, Action, the old Answer, and Waiting', () => {
  /** A question of 400 characters: the hub's Ask carries 300 of them, the panel shows it whole. */
  const LONG = `Which folder keeps the memory index ${'and the journal of its changes '.repeat(12)}`.slice(0, 399) + '?'
  const TICKET_FILE =
    '# 04: Keep the memory index\n\nType: task\nStatus: blocked 2026-12-05T10:00Z\nSource: owner, https://example.com/decisions/7\n\n' +
    '## Что происходит\n\nThe index has no home yet.\nTwo folders fit.\n\n## Что строить\n\nThe index.\n'
  const base = (MODEL.tickets[0] as unknown as Record<string, unknown>)
  const modelWith = (tickets: Record<string, unknown>[]): WorkflowModel => ({ ...MODEL, tickets: tickets.map((each) => ({ ...base, ...each })) }) as unknown as WorkflowModel
  const formAsk = (num: number, form: 'question' | 'action', text: string): Ask =>
    ask({ id: `ticket:worfy-memory/0${num}:answer`, kind: 'ticket', verb: 'Answer', title: `0${num}: ticket`, text: text.slice(0, 300), target: { kind: 'ticket', epic: 'worfy-memory', num }, form })
  const QUESTION = { num: 4, title: '04: Keep the memory index', question: LONG, options: ['The data folder (recommended)', 'The Project'], waits: 'owner' }
  const ACTION = { num: 5, slug: 'acceptance', title: '05: Pass the check', action: 'Open the Acceptance view and pass item 2', waits: 'owner' }

  it('the message of a question names the question and the choice; the message of Done names the step', () => {
    const ticket = { epic: 'worfy-memory', num: 4, title: '04: Keep the memory index', blockedReason: 'two folders fit', question: 'Which folder?' }
    expect(ticketAnswerMessage(ticket, 'The Project', false, 'choice')).toBe(
      'The owner answers Ticket worfy-memory 04 «04: Keep the memory index», which waits for them.\n' +
        'Its question: Which folder?\n' +
        `Write this answer into the Ticket and set the Ticket back to open.\n${CLOSE}\n\n` +
        "The owner's choice:\nThe Project",
    )
    expect(ticketAnswerMessage(ticket, 'Neither.', false)).toContain(`Its question: Which folder?\nWrite this answer into the Ticket and set the Ticket back to open.\n${CLOSE}\n\nThe owner's words:\nNeither.`)
    const step = { epic: 'worfy-memory', num: 5, title: '05: Pass the check', blockedReason: null, action: 'Open the Acceptance view and pass item 2' }
    expect(ticketActionDoneMessage(step, false)).toBe(
      'The owner did the step Ticket worfy-memory 05 «05: Pass the check» waits for:\n' +
        'Open the Acceptance view and pass item 2\n' +
        `Record it in the Ticket and set the Ticket back to open.\n${CLOSE}`,
    )
    expect(ticketActionDoneMessage(step, true)).toContain(`\n${CLOSE}\nAn Autopilot run goes on: do not start this Ticket in this Wave.`)
  })

  it('Details reads «What happens» by its English heading, else the first section; the link of Source:', () => {
    const english = 'Status: blocked\nSource: the owner, [decision](https://example.com/d/1).\n\n## Done when\n\n- [ ] x\n\n## What happens\n\nIt breaks.\n\n## What to build\n\ny'
    expect(ticketDetails(english)).toEqual({ happens: 'It breaks.', source: 'https://example.com/d/1' })
    expect(ticketDetails(TICKET_FILE)).toEqual({ happens: 'The index has no home yet.\nTwo folders fit.', source: 'https://example.com/decisions/7' })
    expect(ticketDetails('Status: blocked\nSource: the owner\n\nno sections')).toEqual({ happens: null, source: null })
  })

  it('a step names a view of worfy or a link: Open goes there; any other step has no Open', () => {
    expect(actionTarget('Open the Acceptance view and pass item 2')).toEqual({ kind: 'view', view: 'acceptance' })
    expect(actionTarget('Answer the review in Pull requests')).toEqual({ kind: 'view', view: 'pull-requests' })
    expect(actionTarget('Accept the weekly run in the Schedules view')).toEqual({ kind: 'view', view: 'schedules' })
    expect(actionTarget('Approve the app at https://github.com/settings/apps/worfy-ci.')).toEqual({ kind: 'url', url: 'https://github.com/settings/apps/worfy-ci' })
    expect(actionTarget('Put the test keys into the vault')).toBeNull()
  })

  it('Question: the whole question of 400 characters, its options as buttons, a field; an option goes to the Orchestrator with the question and the choice', async () => {
    screenState.model = modelWith([QUESTION])
    await mount([formAsk(4, 'question', LONG)])
    const line = lineOf('ticket:worfy-memory/04:answer')
    expect(within(line).getAllByRole('button')[0]!.querySelector('.w-needs-you__verb')?.textContent).toBe('Question')
    const shown = within(line).getByTestId('ticket-question')
    expect(LONG).toHaveLength(400)
    expect(shown.textContent).toBe(LONG)
    expect(screen.queryByTestId('ticket-no-question')).toBeNull()
    const options = within(line).getAllByTestId('ticket-option')
    expect(options.map((each) => each.textContent)).toEqual(['The data folder (recommended)', 'The Project'])
    expect(options[0]!.getAttribute('data-recommended')).toBe('true')
    expect(screen.getByTestId('ticket-answer-field')).toBeTruthy()
    await click(options[1]!)
    const text = ticketAnswerMessage({ epic: 'worfy-memory', num: 4, title: '04: Keep the memory index', blockedReason: 'Which folder holds the index: the data folder or the Project?', question: LONG }, 'The Project', false, 'choice')
    expect(sent('agent.send')).toEqual([{ sessionId: ORCHESTRATOR, attachments: [], text }])
    expect(text).toContain(LONG)
    expect(sent('asks.answerSent')).toEqual([{ projectId: 'alpha', epic: 'worfy-memory', num: 4 }])
    expect(screen.getByTestId('ticket-answer-sent').getAttribute('data-state')).toBe('sent')
  })

  it('Details opens «What happens» of the Ticket file in the panel, with the link of its Source:; Open Ticket stays', async () => {
    answers['tickets.read'] = () => ({ path: '/repos/alpha/.scratch/worfy-memory/issues/04-index.md', relative: '.scratch/worfy-memory/issues/04-index.md', text: TICKET_FILE })
    screenState.model = modelWith([QUESTION])
    await mount([formAsk(4, 'question', LONG)])
    expect(screen.queryByTestId('ticket-details')).toBeNull()
    const toggle = screen.getByRole('button', { name: 'Details' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    await click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(sent('tickets.read')).toEqual([{ projectId: 'alpha', epic: 'worfy-memory', num: 4, slug: 'index' }])
    const details = screen.getByTestId('ticket-details')
    expect(details.textContent).toContain('The index has no home yet.\nTwo folders fit.')
    expect(details.textContent).not.toContain('The index.')
    expect(within(details).getByRole('link', { name: 'https://example.com/decisions/7' }).getAttribute('href')).toBe('https://example.com/decisions/7')
    expect(screen.getByRole('button', { name: 'Open Ticket' })).toBeTruthy()
    await click(toggle)
    expect(screen.queryByTestId('ticket-details')).toBeNull()
  })

  it('Action: the step, Done and Open, no field; Done tells the Orchestrator the step is done', async () => {
    screenState.model = modelWith([ACTION])
    await mount([formAsk(5, 'action', ACTION.action)])
    const line = lineOf('ticket:worfy-memory/05:answer')
    expect(within(line).getAllByRole('button')[0]!.querySelector('.w-needs-you__verb')?.textContent).toBe('Action')
    expect(within(line).getByTestId('ticket-action').textContent).toBe('Open the Acceptance view and pass item 2')
    expect(screen.queryByTestId('ticket-answer-field')).toBeNull()
    expect(screen.getByRole('button', { name: 'Details' })).toBeTruthy()
    await click(within(line).getByRole('button', { name: 'Open' }))
    expect(useNavigation.getState().view).toBe('acceptance')
    await click(within(line).getByRole('button', { name: 'Done' }))
    expect(sent('agent.send')).toEqual([
      { sessionId: ORCHESTRATOR, attachments: [], text: ticketActionDoneMessage({ epic: 'worfy-memory', num: 5, title: '05: Pass the check', blockedReason: 'Which folder holds the index: the data folder or the Project?', action: ACTION.action }, false) },
    ])
    expect(sent('asks.answerSent')).toEqual([{ projectId: 'alpha', epic: 'worfy-memory', num: 5 }])
  })

  it('the old Answer: Waits: owner with neither shows its Blocked reason and the field, marked «No question recorded»', async () => {
    await mount([ticketAsk()])
    const body = within(lineOf('ticket:worfy-memory/04:answer')).getByTestId('ticket-answer')
    expect(within(body).getByTestId('ticket-no-question').textContent).toBe('No question recorded')
    expect(body.textContent).toContain('Blocked reason: Which folder holds the index: the data folder or the Project?')
    expect(screen.getByTestId('ticket-answer-field')).toBeTruthy()
    expect(within(lineOf('ticket:worfy-memory/04:answer')).getAllByRole('button')[0]!.querySelector('.w-needs-you__verb')?.textContent).toBe('Answer')
  })

  it('Waiting: a folded section of the Tickets blocked without Waits:, one line each — its title and Blocked reason; not counted on the tab', async () => {
    screenState.model = modelWith([
      { num: 7, slug: 'release', title: '07: Ship the update notes', waits: null, blockedReason: 'Waits for the 0.5 release' },
      { num: 8, slug: 'later', title: '08: Sort the Library', waits: null, blockedReason: 'Postponed by the owner until January' },
      QUESTION,
    ])
    list = listOf([])
    render(<ProjectPanel blocks={[]} projectId="alpha" nodeId="orch" sessionId={ORCHESTRATOR} claudeSessionId="orch-claude" workSections={[{ id: 'needs-you', Component: NeedsYou }, { id: 'waiting', Component: Waiting }]} />)
    await settle()
    expect(screen.getByRole('tab', { name: 'Work' })).toBeTruthy()
    const waiting = screen.getByTestId('waiting')
    const toggle = within(waiting).getByRole('button', { name: /Waiting/ })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.textContent).toBe('Waiting 2')
    expect(within(waiting).queryAllByTestId('waiting-ticket')).toHaveLength(0)
    await click(toggle)
    expect(within(waiting).getAllByTestId('waiting-ticket').map((each) => each.textContent)).toEqual([
      '07: Ship the update notesWaits for the 0.5 release',
      '08: Sort the LibraryPostponed by the owner until January',
    ])
  })

  it('the recommended mark follows the option that carries it, not the first; on a read-only screen an option and Done send nothing and say why', async () => {
    screenState.readOnly = READ_ONLY
    screenState.model = modelWith([{ ...QUESTION, options: ['The Project', 'The data folder (recommended)', 'Neither'] }, ACTION])
    await mount([formAsk(4, 'question', LONG), formAsk(5, 'action', ACTION.action)])
    const options = within(lineOf('ticket:worfy-memory/04:answer')).getAllByTestId('ticket-option')
    expect(options.map((each) => each.getAttribute('data-recommended'))).toEqual(['false', 'true', 'false'])
    await click(options[1]!)
    expect(options[1]!.getAttribute('aria-disabled')).toBe('true')
    expect(options[1]!.getAttribute('aria-description')).toBe(READ_ONLY)
    await click(within(lineOf('ticket:worfy-memory/05:answer')).getAllByRole('button')[0]!)
    const done = screen.getByTestId('ticket-action-done')
    expect(done.getAttribute('aria-disabled')).toBe('true')
    expect(done.getAttribute('aria-description')).toBe(READ_ONLY)
    await click(done)
    expect(sent('agent.send')).toEqual([])
    expect(sent('asks.answerSent')).toEqual([])
  })

  it('Details opens in the panel and leaves the Canvas alone; Open Ticket is what leads to the Canvas', async () => {
    answers['tickets.read'] = () => ({ path: '/repos/alpha/.scratch/worfy-memory/issues/04-index.md', relative: '.scratch/worfy-memory/issues/04-index.md', text: TICKET_FILE })
    screenState.model = modelWith([QUESTION])
    const opened: unknown[] = []
    const actions = { openTicket: (ticket: unknown) => void opened.push(ticket), openSession: () => undefined, openPullRequests: () => undefined, openAcceptance: () => undefined, openSchedules: () => undefined, openOrchestrator: () => undefined, showOrchestratorCard: () => undefined, startAgain: () => undefined, showPoll: () => undefined }
    const { NeedsYouList } = await import('../../src/renderer/project-panel/NeedsYou')
    render(<NeedsYouList projectId="alpha" asks={[formAsk(4, 'question', LONG)]} revision={1} orchestrator={ORCHESTRATOR} orchestratorIds={new Set([ORCHESTRATOR])} actions={actions} />)
    await settle()
    await click(screen.getByRole('button', { name: 'Details' }))
    expect(screen.getByTestId('ticket-details')).toBeTruthy()
    expect(opened).toEqual([])
    await click(screen.getByRole('button', { name: 'Open Ticket' }))
    expect(opened).toEqual([{ kind: 'ticket', epic: 'worfy-memory', num: 4 }])
  })

  it('no Waiting Ticket: no section', async () => {
    screenState.model = modelWith([QUESTION])
    render(<Waiting projectId="alpha" nodeId="orch" sessionId={ORCHESTRATOR} openDetail={() => undefined} />)
    await settle()
    expect(screen.queryByTestId('waiting')).toBeNull()
  })
})
