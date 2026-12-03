// A side question in the Session view (worfy-polish ticket 181; src/renderer/session/side-questions.ts,
// SideQuestions.tsx): `/btw <question>` in the input field is asked by agent.sideQuestion, never sent as a message, and
// its answer stands over the field until it is dismissed, outside the transcript.
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Attachment } from '../../src/shared/agent/attachments'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { OrchestratorView } from '../../src/shared/ipc/orchestrator'

const READ_ONLY = 'Read only: the other Machine gave no write access'
let readOnly: string | null = null
vi.mock('../../src/renderer/projects/useProjects', async (original) => ({
  ...(await original<typeof import('../../src/renderer/projects/useProjects')>()),
  useReadOnly: () => readOnly,
}))

const view: OrchestratorView = { projectId: 'alpha', nodeId: 'orch', sessionId: 'live-1', state: 'idle', error: null, model: 'claude-opus-5-5', costUsd: 0, statusBlock: null, version: 1 }
const FILE: Attachment = { kind: 'file', name: 'notes.txt', path: '/p/notes.txt', size: 3, copied: false }

const asked: { channel: string; input: unknown }[] = []
const handlers = new Map<string, (payload: unknown) => void>()
let sideQuestion: () => unknown

beforeEach(() => {
  vi.resetModules()
  readOnly = null
  asked.length = 0
  handlers.clear()
  sideQuestion = () => ({ ok: true, value: { refused: null } })
  const answers: Record<string, unknown> = {
    'orchestrator.view': { view },
    'orchestrator.open': view,
    'agent.send': undefined,
    'agent.controls': { settings: { model: null, effort: null, permissionMode: 'bypassPermissions' }, queue: { items: [], paused: false } },
    'agent.models': { models: [] },
    'agent.attachPick': { results: [{ ok: true, attachment: FILE }] },
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: unknown) => {
      asked.push({ channel, input })
      if (channel === 'agent.sideQuestion') return Promise.resolve(sideQuestion())
      return Promise.resolve(channel in answers ? { ok: true, value: answers[channel] } : { ok: false, error: `no ${channel}` })
    },
    on: (channel: string, handler: (payload: unknown) => void) => {
      handlers.set(channel, handler)
      return handlers.size
    },
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(() => {
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

async function mount() {
  const { SessionPanel } = await import('../../src/renderer/session/SessionView')
  render(<SessionPanel projectId="alpha" projectName="alpha" nodeId="orch" blocks={[]} />)
  await screen.findByText('claude-opus-5-5')
  return screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message Orchestrator' })
}

const type = async (field: HTMLElement, value: string) => {
  fireEvent.change(field, { target: { value } })
  await act(async () => {
    fireEvent.keyDown(field, { key: 'Enter' })
  })
}
const sides = () => asked.filter((each) => each.channel === 'agent.sideQuestion').map((each) => each.input as { sessionId: string; id: string; question: string })
const sent = () => asked.filter((each) => each.channel === 'agent.send')
const answer = (id: string, reply: { answer: string | null; error: string | null }) => act(() => handlers.get('agent.sideAnswer')?.({ sessionId: 'live-1', id, ...reply }))

describe('/btw in the input field of the Session view', () => {
  it('asks aside and sends no message; the answer stands over the field, outside the transcript, until dismissed', async () => {
    const field = await mount()
    await type(field, '/btw What broke?')
    expect(sides()).toEqual([{ sessionId: 'live-1', id: expect.any(String) as string, question: 'What broke?' }])
    expect(sent()).toEqual([])
    expect(field.value).toBe('')
    expect(screen.getByTestId('side-question-text').textContent).toBe('What broke?')
    expect(screen.getByTestId('side-question-reply').textContent).toBe('Answering…')
    answer('another window', { answer: 'not ours', error: null })
    expect(screen.getByTestId('side-question-reply').textContent).toBe('Answering…')
    answer(sides()[0]!.id, { answer: 'It is the **parser**.', error: null })
    expect(within(screen.getByTestId('side-question-reply')).getByText('parser').tagName).toBe('STRONG')
    expect(screen.queryByTestId('transcript-prompt')).toBeNull()
    expect(screen.queryByTestId('transcript-text')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss side question' }))
    expect(screen.queryByTestId('side-question')).toBeNull()
  })

  it('shows main’s refusal, and a failed answer, in words', async () => {
    const field = await mount()
    sideQuestion = () => ({ ok: true, value: { refused: 'The agent of this Session takes no side questions (/btw)' } })
    await type(field, '/btw one')
    expect(screen.getByRole('alert').textContent).toBe('The agent of this Session takes no side questions (/btw)')
    sideQuestion = () => ({ ok: true, value: { refused: null } })
    await type(field, '/btw two')
    answer(sides()[1]!.id, { answer: null, error: 'Query closed before response received' })
    expect(screen.getAllByRole('alert').map((each) => each.textContent)).toEqual(['The agent of this Session takes no side questions (/btw)', 'Query closed before response received'])
  })

  it('an answer that comes after Dismiss is dropped', async () => {
    const field = await mount()
    await type(field, '/btw one')
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss side question' }))
    answer(sides()[0]!.id, { answer: 'late', error: null })
    expect(screen.queryByTestId('side-question')).toBeNull()
  })

  it('an empty question is refused, and the field keeps its text', async () => {
    const field = await mount()
    await type(field, '/btw ')
    expect(screen.getByTestId('input-error').textContent).toBe('Type the question after /btw')
    expect(field.value).toBe('/btw ')
    expect(sides()).toEqual([])
    expect(sent()).toEqual([])
  })

  it('a question with files is refused, and the files stay', async () => {
    const field = await mount()
    await act(async () => {
      fireEvent.click(screen.getByTestId('input-attach'))
    })
    await screen.findByTestId('attachment-chip')
    await type(field, '/btw what is in it?')
    expect(screen.getByTestId('input-error').textContent).toBe('A side question (/btw) takes no files: remove them, or send a message')
    expect(screen.getByTestId('attachment-chip')).toBeTruthy()
    expect(sides()).toEqual([])
  })

  it('on a read-only screen of a Linked machine nothing is asked: the field is off and says why', async () => {
    readOnly = READ_ONLY
    const field = await mount()
    expect(field.disabled).toBe(true)
    expect(field.placeholder).toBe(READ_ONLY)
    await type(field, '/btw one')
    expect(sides()).toEqual([])
  })

  it('any other message goes to the agent as before', async () => {
    const field = await mount()
    await type(field, 'see /btw later')
    expect(sent().map((each) => each.input)).toEqual([{ sessionId: 'live-1', text: 'see /btw later' }])
    expect(sides()).toEqual([])
  })
})
