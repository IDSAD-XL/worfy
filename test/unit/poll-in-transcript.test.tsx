// Where a round of questions is a poll and where it stays text (worfy-live-blocks ticket 02): the chats of the Session
// views, live and read-only, of Claude Code; nowhere else. And what its text can do there: nothing. Rendered against a
// fake bridge: no main process, no ~/.claude.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { SKILL_ROUND } from '../poll-samples'

const PROJECT = 'alpha-0000000b'
const ROOT = '/repo/alpha'
const SESSION = '86868686-8686-4868-8868-868686868686'
const NODE = 'node-1'
const EMAIL = 'anna.made-up@example.com'
const EMAIL_PH = '‹EMAIL_1›'

const sessionNode = (data: Record<string, unknown>) => ({ id: NODE, kind: 'session', x: 0, y: 0, w: 340, h: 220, hidden: false, locked: false, pinned: false, data })
const nodeView = (more: Record<string, unknown> = {}) => ({ projectId: PROJECT, nodeId: NODE, vendor: 'claude', kind: null, sessionId: SESSION, sdkSessionId: SESSION, state: 'idle', error: null, cwd: ROOT, model: null, version: 1, ...more })
const person = (text: string): AgentEvent => ({ type: 'notice', kind: 'user', text })
const says = (text: string, more: Partial<Extract<AgentEvent, { type: 'text' }>> = {}): AgentEvent => ({ type: 'text', text, messageId: 'm1', parentToolUseId: null, synthetic: false, ...more })
const SKILL: AgentEvent = { type: 'tool_use', id: 'toolu_skill', name: 'Skill', input: { skill: 'worfy:grilling' }, parentToolUseId: null }
const read = (content: string): AgentEvent[] => [
  { type: 'tool_use', id: 'toolu_read', name: 'Read', input: { file_path: '/repo/alpha/notes.md' }, parentToolUseId: null },
  { type: 'tool_result', toolUseId: 'toolu_read', content, isError: false, parentToolUseId: null },
]

let answers: Record<string, (input: unknown) => unknown>
const asked: { channel: string; input: unknown }[] = []
const handlers = new Map<string, ((payload: unknown) => void)[]>()
let nodes: unknown[]
let past: AgentEvent[]

beforeEach(() => {
  vi.resetModules()
  asked.length = 0
  handlers.clear()
  nodes = [sessionNode({ origin: 'worfy', vendor: 'claude', sessionId: SESSION })]
  past = []
  answers = {
    'projects.list': () => ({ projects: [{ id: PROJECT, name: 'alpha', path: ROOT, branch: 'main' }], activeId: PROJECT, revision: 1 }),
    'linked.state': () => ({ machines: [] }),
    'claudeHome.sessions': () => ({ live: [], history: [{ sessionId: SESSION, title: 'Photos', size: 10, modifiedAt: 0, live: false, cwd: ROOT }] }),
    'claudeHome.live': () => ({ live: [] }),
    'claudeHome.close': () => ({ closed: true }),
    'claudeHome.subagentTranscript': () => ({ found: past.length > 0, events: past, reset: false, more: false, cursor: { offset: 0, fileId: null } }),
    'claudeHome.transcript': () => ({ found: past.length > 0, events: past, reset: false, more: false, cursor: { offset: 0, fileId: null } }),
    'layout.get': () => ({ projectId: PROJECT, layout: { nodes, viewport: { x: 0, y: 0, zoom: 1 } }, revision: 1 }),
    'sessions.views': () => ({ views: [nodeView()] }),
    'orchestrator.view': () => ({ view: null }),
    'agent.controls': () => ({ settings: { model: null, effort: null, permissionMode: 'bypassPermissions' }, queue: { items: [], paused: false }, quietSince: null }),
    'agent.maskingTable': () => ({ values: { [EMAIL_PH]: EMAIL } }),
    'agent.send': (input) => ({ text: (input as { text: string }).text }),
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
})

afterEach(() => {
  cleanup()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const settle = () => act(async () => new Promise((done) => setTimeout(done, 0)))
const polls = () => screen.queryAllByTestId('poll')
const log = () => screen.getByTestId('transcript')
const arrive = (...events: AgentEvent[]) => act(() => events.forEach((event) => handlers.get('agent.event')?.forEach((handler) => handler({ sessionId: SESSION, event }))))

/** The live view of the Session on the Node, with these events come. */
async function live(...events: AgentEvent[]): Promise<void> {
  const { SessionPanel } = await import('../../src/renderer/session/SessionView')
  render(<SessionPanel projectId={PROJECT} projectName="alpha" nodeId={NODE} blocks={[]} />)
  await settle()
  arrive(...events)
  await settle()
}

/** The read-only view of the Session, or of a Subagent of it, over these events of its transcript. */
async function stored(events: AgentEvent[], agentId?: string): Promise<void> {
  past = events
  answers['sessions.views'] = () => ({ views: [] })
  const navigation = await import('../../src/renderer/session/navigation')
  const { ExternalSessionPanel } = await import('../../src/renderer/session/ExternalSessionPanel')
  navigation.openSession({ nodeId: NODE, projectId: PROJECT, external: { sessionId: SESSION, agentId } })
  render(<ExternalSessionPanel projectId={PROJECT} nodeId={NODE} sessionId={SESSION} agentId={agentId} />)
  await waitFor(() => expect(screen.getByTestId('transcript').textContent).not.toBe(''))
}

describe('a round of questions is a poll', () => {
  it('in the chat of a Session, once its message is finished, and is answered there', async () => {
    await live(person('/worfy:grill-me'), SKILL, { type: 'delta', kind: 'text', text: SKILL_ROUND, parentToolUseId: null })
    // A delta waits for the next frame.
    await waitFor(() => expect(log().textContent).toContain('Q1 - Storage'))
    expect(polls()).toHaveLength(0)
    arrive(says(SKILL_ROUND))
    expect(polls()).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Yes to all advice' }))
    fireEvent.click(screen.getByRole('button', { name: 'Send answers' }))
    await settle()
    const text = 'Answers to your questions (2 of 2):\n\nQ1. Storage: yes, as you advise\nQ2. Retries: yes, as you advise'
    expect(asked.filter(({ channel }) => channel === 'agent.send').map(({ input }) => input)).toEqual([{ sessionId: SESSION, text, answerText: true }])
    arrive(person(text))
    expect(polls()[0]!.dataset.state).toBe('answered')
  })

  it('and stays open when worfy itself tells the agent to go on', async () => {
    await live(SKILL, says(SKILL_ROUND), { type: 'prompt', text: 'continue', own: true })
    expect(polls()[0]!.dataset.state).toBe('open')
    arrive({ type: 'prompt', text: 'later' })
    expect(polls()[0]!.dataset.state).toBe('chat')
  })

  it('in the chat of a Product Session', async () => {
    nodes = [sessionNode({ origin: 'worfy', vendor: 'claude', kind: 'product', sessionId: SESSION })]
    answers['sessions.views'] = () => ({ views: [nodeView({ kind: 'product' })] })
    await live(SKILL, says(SKILL_ROUND))
    expect(polls()).toHaveLength(1)
    expect(within(polls()[0]!).getAllByTestId('poll-question')).toHaveLength(2)
  })

  it('in the history of a Session that does not run, inactive, with where to answer it', async () => {
    await stored([person('/worfy:grill-me'), SKILL, says(SKILL_ROUND)])
    await waitFor(() => expect(screen.getByTestId('poll-status').textContent).toBe('Resume this Session to answer'))
    fireEvent.click(screen.getAllByTestId('poll-yes')[0]!)
    expect(screen.getAllByTestId('poll-question').map((each) => each.dataset.answered)).toEqual(['false', 'false'])
  })

  it('in the turns before Resume, folded where the person answered', async () => {
    past = [SKILL, says(SKILL_ROUND), person('1 yes, 2 later')]
    await live()
    expect(polls().map((each) => each.dataset.state)).toEqual(['chat'])
  })
})

describe('the same text stays text', () => {
  const text = (): void => {
    expect(log().textContent).toContain('Q1 - Storage')
    expect(polls()).toHaveLength(0)
  }

  it('in a message of the person', async () => {
    await live(SKILL, person(SKILL_ROUND.replaceAll('**', '')))
    text()
  })

  it('in the result of a tool, and in the answer that repeats it', async () => {
    await live(SKILL, ...read(`Notes\n${SKILL_ROUND}`), says(SKILL_ROUND))
    text()
  })

  it('where the skill was never called', async () => {
    await live(person('How does a round look?'), says(SKILL_ROUND))
    text()
  })

  it('of a Subagent', async () => {
    await stored([SKILL, says(SKILL_ROUND)], 'a1')
    text()
  })

  it('of a Codex Session, live and stored', async () => {
    nodes = [sessionNode({ origin: 'worfy', vendor: 'codex', sessionId: SESSION })]
    answers['sessions.views'] = () => ({ views: [nodeView({ vendor: 'codex' })] })
    await live(SKILL, says(SKILL_ROUND))
    text()
    cleanup()
    await stored([SKILL, says(SKILL_ROUND)])
    text()
  })

  // A Ticket, an ADR, a PR and the preview of a file draw their text with Markdown itself.
  it('wherever else Markdown is drawn: only the rows of the Transcript ask for polls', async () => {
    const { Markdown } = await import('../../src/renderer/markdown/Markdown')
    const { PollsContext, usePolls } = await import('../../src/renderer/polls/polls')
    const Page = () => (
      <PollsContext.Provider value={usePolls({ events: [SKILL, says(SKILL_ROUND)], whole: true, session: 's', sessionId: 's', refusal: null })}>
        <Markdown text={SKILL_ROUND} />
      </PollsContext.Provider>
    )
    render(<Page />)
    expect(document.body.textContent).toContain('❓ Q1 - Storage')
    expect(polls()).toHaveLength(0)
    const src = join(import.meta.dirname, '../../src/renderer')
    const users = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((file) => /\.tsx?$/.test(file) && /from '[./]*polls\/Poll'/.test(readFileSync(join(src, file), 'utf8')))
    expect(users.map((file) => file.replaceAll('\\', '/'))).toEqual(['session/Transcript.tsx'])
  })
})

describe('the text of a poll', () => {
  const HOSTILE = [
    'Look: <img src=x onerror="globalThis.hit=1">',
    '❓ **Q1** - **Pick <img src=x onerror="globalThis.hit=2">**: Which <script>globalThis.hit=3</script> one, by [the plan](https://example.com/plan)?',
    '- (a) **<img src=x onerror="globalThis.hit=4">** - <b>bold</b>\n- (b) `rm -rf .`',
    '```sh\nrm -rf .\n```',
    '➡️ (b), [here](javascript:alert(1)).',
  ].join('\n\n')

  it('is drawn as text: no element of it, no command, and a link names its host', async () => {
    await live(SKILL, says(HOSTILE))
    const poll = polls()[0]!
    expect(log().querySelectorAll('img, script, iframe')).toHaveLength(0)
    expect((globalThis as { hit?: number }).hit).toBeUndefined()
    expect(within(poll).getAllByTestId('poll-option').map((each) => each.textContent)).toEqual(['a<img src=x onerror="globalThis.hit=4"> <b>bold</b>', 'brm -rf . Advice'])
    expect(poll.textContent).toContain('Pick <img src=x onerror="globalThis.hit=2">')
    expect(poll.querySelector('pre')).not.toBeNull()
    expect(within(poll).queryByRole('button', { name: /^Run/ })).toBeNull()
    expect(within(poll).getByRole('link', { name: 'the plan' }).parentElement!.textContent).toContain('example.com')
    expect(poll.querySelector('[href^="javascript"]')).toBeNull()
  })
})

describe('Masking', () => {
  const ROUND = `❓ **Q1** - **Mail to ${EMAIL_PH}**: Who gets it?\n\n- (a) ${EMAIL_PH}\n- (b) nobody\n\n➡️ (a), ${EMAIL_PH} asked for it.`

  it('shows the real value in every label and sends the placeholder', async () => {
    await live(SKILL, says(ROUND))
    await waitFor(() => expect(screen.getAllByTestId('masked-value').map((value) => [value.textContent, value.title])).toEqual([1, 2, 3].map(() => [EMAIL, EMAIL_PH])))
    expect(polls()[0]!.textContent).not.toContain(EMAIL_PH)
    expect(polls()[0]!.getAttribute('aria-label')).toBe(`1 question: Mail to ${EMAIL}`)
    fireEvent.click(screen.getAllByTestId('poll-option')[0]!, { detail: 1 })
    fireEvent.click(screen.getByRole('button', { name: 'Send answers' }))
    await settle()
    const text = `Answers to your questions (1 of 1):\n\nQ1. Mail to ${EMAIL_PH}: (a) ${EMAIL_PH}`
    expect(asked.filter(({ channel }) => channel === 'agent.send').map(({ input }) => (input as { text: string }).text)).toEqual([text])
    arrive(person(text))
    expect(screen.getByTestId('poll-answer').textContent).toBe(`Q1Mail to ${EMAIL}${EMAIL}`)
  })
})
