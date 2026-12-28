// What Claude Code asks in the chat of the Assistant, from its canUseTool to the click of the window (worfy-polish ticket
// 556): the question stands in the section's view, the channel `assistant.answer` (src/shared/ipc/assistant.ts) gives the
// person's Allow or Deny to it, and without one the call does not go. The channel is local: a Linked machine answers
// nothing here. What the real Claude Code asks about is test/contract/assistant-session-claude.test.ts.
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ChatQuestions } from '../../src/main/assistant/session/question'
import { AssistantWindow, type AssistantWindowDeps } from '../../src/main/assistant/window/view'
import { assistantHandlers } from '../../src/main/ipc/assistant'
import { registerIpc } from '../../src/main/ipc/index'
import { CHAT_QUESTION_UNANSWERED, CHAT_QUESTION_WAIT_MS, chatCanUseTool } from '../../src/main/vendors/claude/assistant-chat-options'
import { assistantAnswer } from '../../src/shared/ipc/assistant'
import { IPC_CHANNEL_PREFIX } from '../../src/shared/ipc/channels'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

async function world() {
  const questions = new ChatQuestions()
  // The section with nothing else in it.
  const section = Object.assign(Object.create(AssistantWindow.prototype) as AssistantWindow, { deps: { questions } as unknown as AssistantWindowDeps })
  const handlers = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>()
  await registerIpc({ handle: (channel, listener) => handlers.set(channel, listener) }, { modules: { './assistant.ts': () => Promise.resolve(assistantHandlers(() => section)) }, isTrustedSender: () => true })
  const stop = new AbortController()
  return {
    questions,
    stop,
    ask: () => chatCanUseTool(questions.asker)('Bash', { command: 'rm -rf *' }, { signal: stop.signal, toolUseID: 'toolu_1', requestId: 'request-1', suggestions: [] } as unknown as Parameters<ReturnType<typeof chatCanUseTool>>[2]),
    answer: (input: unknown) => handlers.get(`${IPC_CHANNEL_PREFIX}assistant.answer`)!({ senderFrame: { url: 'app://index.html' } } as unknown as IpcMainInvokeEvent, input),
  }
}

it('Allow lets the one call go, Deny does not; a question answered once is over', async () => {
  expect(assistantAnswer.access).toBe('local')
  const w = await world()
  for (const kind of ['allow', 'deny'] as const) {
    const asked = w.ask()
    await vi.advanceTimersByTimeAsync(0)
    const [question] = w.questions.open()
    // Allow and Deny alone: nothing is remembered for the next call.
    expect(question!.options.map((option) => option.kind)).toEqual(['allow', 'deny'])
    const input = { requestId: question!.requestId, optionId: question!.options.find((option) => option.kind === kind)!.id }
    expect(await w.answer(input)).toEqual({ ok: true, value: { answered: true } })
    expect(await asked).toMatchObject({ behavior: kind })
    expect(w.questions.open()).toEqual([])
    expect(await w.answer(input)).toEqual({ ok: true, value: { answered: false } })
  }
})

it('an answer that names no option of the question answers nothing', async () => {
  const w = await world()
  const asked = w.ask()
  await vi.advanceTimersByTimeAsync(0)
  const { requestId } = w.questions.open()[0]!
  expect(await w.answer({ requestId, optionId: 'allow-everything' })).toMatchObject({ ok: false })
  expect(w.questions.open()).toHaveLength(1)
  w.stop.abort()
  expect(await asked).toMatchObject({ behavior: 'deny' })
})

it('nobody answers in time: the call is refused, and the model is told to end its answer', async () => {
  const w = await world()
  const asked = w.ask()
  await vi.advanceTimersByTimeAsync(CHAT_QUESTION_WAIT_MS - 1)
  expect(w.questions.open()).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(await asked).toEqual({ behavior: 'deny', message: CHAT_QUESTION_UNANSWERED })
  expect(w.questions.open()).toEqual([])
})

it('the end of its Claude Code closes the question without a yes', async () => {
  const w = await world()
  const asked = w.ask()
  await vi.advanceTimersByTimeAsync(0)
  w.questions.cancel()
  expect(await asked).toMatchObject({ behavior: 'deny' })
  expect(w.questions.open()).toEqual([])
})
