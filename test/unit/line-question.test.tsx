// A question about lines of a Code story (worfy-code-stories ticket 12): lines selected in the code of a step open a
// question field after them (src/renderer/stories/LineQuestion.tsx); the progress bar stands in its place while the
// invisible agent answers; the answer appears after the same lines, with its source and the lines it rests on. An
// answer with nothing to rest on says so in the story's words. main is stood in; its side is test/unit/story-ask.test.ts.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoryAnswer, StoryAskOutcome } from '../../src/shared/ipc/stories'
import { storySchema, type Story, type StoryFile } from '../../src/shared/stories/schema'

const ipc = vi.hoisted(() => ({
  invoke: vi.fn(),
  subscribe: vi.fn(),
  hasPreloadBridge: () => false,
  windowMachine: () => null,
}))
vi.mock('../../src/renderer/ipc', async (importOriginal) => ({ ...ipc, followed: (await importOriginal<typeof import('../../src/renderer/ipc')>()).followed }))

const { StoryView } = await import('../../src/renderer/stories/StoryView')
const { LineAnswer } = await import('../../src/renderer/stories/LineQuestion')
const { openMadeStory, storyOwnCode } = await import('../../src/renderer/stories/open')
const { Markdown } = await import('../../src/renderer/markdown/Markdown')

const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'code-story-answers')
const HEAD = 'a'.repeat(40)
const DIGEST = 'b'.repeat(64)
/** The Russian PR story of the shared cases; a new object each time, as each opening of a story reads it anew. */
const story = (): Story =>
  storySchema.parse({
    kind: 'pr',
    header: { title: 'Cart total in cents', epic: 'demo-cart', ticket: '04', pr: 212, language: 'ru', commit: HEAD },
    ...(JSON.parse(readFileSync(join(FIXTURES, 'pr-ru.json'), 'utf8')) as object),
  })
const STORY = story()

const ANSWER: StoryAnswer = {
  at: '2026-11-16T12:00:00.000Z',
  question: 'Why skip a zero quantity?',
  answer: 'A line with no items adds nothing.',
  source: 'code',
  about: { ticket: '04', step: 2, path: 'src/coupon.ts', from: 11, to: 12 },
  lines: [`src/coupon.ts:11@${HEAD}`],
  digest: DIGEST,
}

let listeners: ((payload: { storyId: string; text: string }) => void)[]
let answer: (result: { ok: true; value: StoryAskOutcome }) => void
/** What main answers to stories.answers: the digest of the shown story and the answers kept for it. */
let kept: { digest: string; answers: StoryAnswer[] }

beforeEach(() => {
  listeners = []
  kept = { digest: DIGEST, answers: [] }
  ipc.subscribe.mockReset()
  ipc.subscribe.mockImplementation((channel: string, handler: (payload: { storyId: string; text: string }) => void) => {
    if (channel === 'stories.activity') listeners.push(handler)
    return () => {
      listeners = listeners.filter((listener) => listener !== handler)
    }
  })
  ipc.invoke.mockReset()
  ipc.invoke.mockImplementation((channel: string) => {
    if (channel === 'stories.ask') return new Promise((resolve) => (answer = resolve))
    if (channel === 'stories.answers') return Promise.resolve({ ok: true, value: kept })
    return Promise.resolve({ ok: true, value: { stopped: true } })
  })
})

afterEach(() => {
  cleanup()
})

/** The view at the first code step of the story (screen 2), with the code shown. */
async function atCodeStep(): Promise<HTMLElement> {
  render(<StoryView story={story()} codeOf={storyOwnCode} projectId="project-1" />)
  fireEvent.click(screen.getByRole('button', { name: 'Next screen' }))
  return screen.findByTestId('md-story-code')
}

/** Selects lines `from`..`to` of the shown code, as a drag of the mouse does, and lets the mouse go. */
function selectLines(code: HTMLElement, from: number, to: number): void {
  const first = code.querySelector(`[data-line="${String(from)}"] .w-md__story-text`)!
  const last = code.querySelector(`[data-line="${String(to)}"] .w-md__story-text`)!
  const range = document.createRange()
  range.setStart(first.firstChild!, 0)
  range.setEnd(last.firstChild!, 3)
  const selection = globalThis.getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)
  fireEvent.mouseUp(last)
}

/** Whether `a` comes before `b` in the document. */
const before = (a: Element, b: Element): boolean => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0

describe('a question about a story made by the button (worfy-code-stories ticket 11)', () => {
  it('names the key main kept the story under: the answers are read and the question is asked by it; a story file names none', async () => {
    const made = story()
    openMadeStory('project-1', made, 'shop/api#212')
    render(<StoryView story={made} codeOf={storyOwnCode} projectId="project-1" />)
    fireEvent.click(screen.getByRole('button', { name: 'Next screen' }))
    const madeCode = await screen.findByTestId('md-story-code')
    await waitFor(() => expect(ipc.invoke.mock.calls.filter(([channel]) => channel === 'stories.answers').map(([, input]) => (input as { key?: string }).key)).toEqual(['shop/api#212']))
    // Its read marks too (ticket 13): under the same key as its answers.
    expect(ipc.invoke.mock.calls.filter(([channel]) => channel === 'stories.marks').map(([, input]) => (input as { key?: string }).key)).toEqual(['shop/api#212'])
    selectLines(madeCode, 11, 11)
    fireEvent.change(await screen.findByRole('textbox', { name: 'Вопрос о строке 11' }), { target: { value: 'Why?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Спросить' }))
    expect(ipc.invoke.mock.calls.find(([channel]) => channel === 'stories.ask')![1]).toMatchObject({ key: 'shop/api#212', question: 'Why?' })
    cleanup()

    // The same text opened from its file: no key, main names it by what the story names.
    ipc.invoke.mockClear()
    const code = await atCodeStep()
    await waitFor(() => expect(ipc.invoke.mock.calls.some(([channel]) => channel === 'stories.answers')).toBe(true))
    expect(ipc.invoke.mock.calls.find(([channel]) => channel === 'stories.answers')![1]).not.toHaveProperty('key')
    expect(ipc.invoke.mock.calls.find(([channel]) => channel === 'stories.marks')![1]).not.toHaveProperty('key')
    selectLines(code, 11, 11)
    fireEvent.change(await screen.findByRole('textbox', { name: 'Вопрос о строке 11' }), { target: { value: 'Why?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Спросить' }))
    expect(ipc.invoke.mock.calls.find(([channel]) => channel === 'stories.ask')![1]).not.toHaveProperty('key')
  })
})

describe('a question about lines of a Code story', () => {
  it('shows every line asked about as selected, the last one too, and a single line', async () => {
    const selected = (): (string | null)[] => [...screen.getByTestId('story-view').querySelectorAll('[data-line][data-selected="true"]')].map((line) => line.getAttribute('data-line'))
    selectLines(await atCodeStep(), 11, 12)
    await screen.findByRole('textbox', { name: 'Вопрос о строках 11–12' })
    expect(selected()).toEqual(['11', '12'])
    cleanup()

    selectLines(await atCodeStep(), 14, 14)
    await screen.findByRole('textbox', { name: 'Вопрос о строке 14' })
    expect(selected()).toEqual(['14'])
  })

  it('opens the field after the selected lines; the progress bar stands in its place; the answer appears after the same lines', async () => {
    const code = await atCodeStep()
    selectLines(code, 11, 12)
    const field = await screen.findByRole('textbox', { name: 'Вопрос о строках 11–12' })
    const view = screen.getByTestId('story-view')
    expect(before(view.querySelector('[data-line="12"]')!, field)).toBe(true)
    expect(before(field, view.querySelector('[data-line="13"]')!)).toBe(true)
    expect(view.querySelector('[data-line="11"]')?.getAttribute('data-selected')).toBe('true')

    fireEvent.change(field, { target: { value: 'Why skip a zero quantity?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Спросить' }))
    const asked = ipc.invoke.mock.calls.find(([channel]) => channel === 'stories.ask')![1] as { questionId: string; projectId: string; story: StoryFile; about: unknown; code: string; question: string }
    expect(asked).toMatchObject({ projectId: 'project-1', story: STORY, about: { ticket: '04', step: 2, path: 'src/coupon.ts', from: 11, to: 12 }, question: 'Why skip a zero quantity?' })
    expect(asked.code).toBe('  if (coupon.expires < today) return 0\n  if (coupon.percent <= 0) return 0')

    const progress = await screen.findByTestId('line-question-progress')
    expect(screen.queryByRole('textbox')).toBeNull()
    act(() => listeners.forEach((listener) => listener({ storyId: asked.questionId, text: 'Read src/cart.ts' })))
    expect(within(progress).getByText('Read src/cart.ts')).toBeTruthy()

    await act(async () => answer({ ok: true, value: { status: 'answer', answer: ANSWER } }))
    const shown = await screen.findByTestId('line-answer')
    expect(shown.textContent).toContain('A line with no items adds nothing.')
    expect(shown.textContent).toContain('src/coupon.ts:11')
    // The link's commit stays in its title; the line shows the place only. The source is named in the story's words.
    expect(shown.textContent).not.toContain('@')
    expect(within(shown).getByText('Код')).toBeTruthy()
    expect(shown.getAttribute('data-source')).toBe('code')
    expect(shown.dataset.earlier).toBeUndefined()
    expect(before(view.querySelector('[data-line="12"]')!, shown)).toBe(true)
    expect(before(shown, view.querySelector('[data-line="13"]')!)).toBe(true)
    expect(screen.queryByTestId('line-question-progress')).toBeNull()
  })

  it('Stop ends the answer: main is asked to stop it, and nothing is shown as an answer', async () => {
    const code = await atCodeStep()
    selectLines(code, 11, 11)
    fireEvent.change(await screen.findByRole('textbox', { name: 'Вопрос о строке 11' }), { target: { value: 'Why?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Спросить' }))
    await screen.findByTestId('line-question-progress')
    fireEvent.click(screen.getByRole('button', { name: 'Стоп' }))
    const asked = ipc.invoke.mock.calls.find(([channel]) => channel === 'stories.ask')![1] as { questionId: string }
    expect(ipc.invoke).toHaveBeenCalledWith('stories.stop', { storyId: asked.questionId })
    await act(async () => answer({ ok: true, value: { status: 'stopped' } }))
    expect((await screen.findByTestId('line-question-progress')).dataset.state).toBe('stopped')
    expect(screen.queryByTestId('line-answer')).toBeNull()
  })

  it.each([
    ['refused', { ok: false, error: 'stories.stop: Mini is unreachable' }, 'Mini is unreachable'],
    ['nothing runs under the id', { ok: true, value: { stopped: false } }, 'на этот вопрос уже никто не отвечает'],
  ])('a Stop that did not go through (%s): the bar says why in the story\'s words, and its Stop can be pressed again (worfy-polish ticket 542)', async (_what, result, reason) => {
    const code = await atCodeStep()
    selectLines(code, 11, 11)
    fireEvent.change(await screen.findByRole('textbox', { name: 'Вопрос о строке 11' }), { target: { value: 'Why?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Спросить' }))
    await screen.findByTestId('line-question-progress')
    const before = ipc.invoke.getMockImplementation()!
    ipc.invoke.mockImplementation((channel: string, payload: unknown) => (channel === 'stories.stop' ? Promise.resolve(result) : before(channel, payload)))
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Стоп' })))
    expect(screen.getByTestId('story-stop-refused').textContent).toBe(`Остановить не удалось: ${reason}`)
    expect(screen.getByRole('button', { name: 'Стоп' }).getAttribute('aria-disabled')).toBeNull()
    ipc.invoke.mockImplementation(before)
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Стоп' })))
    expect(ipc.invoke.mock.calls.filter(([channel]) => channel === 'stories.stop')).toHaveLength(2)
    expect(screen.queryByTestId('story-stop-refused')).toBeNull()
  })

  it('shows the reason of a Project whose Vendor has no oneShot in the place of the field', async () => {
    const code = await atCodeStep()
    selectLines(code, 11, 11)
    fireEvent.change(await screen.findByRole('textbox', { name: 'Вопрос о строке 11' }), { target: { value: 'Why?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Спросить' }))
    await act(async () => answer({ ok: true, value: { status: 'unavailable', reason: 'One-off requests run on Claude Code only.' } }))
    const bar = await screen.findByTestId('line-question-progress')
    expect(bar.dataset.state).toBe('unavailable')
    expect(bar.textContent).toContain('One-off requests run on Claude Code only.')
  })

  it("shows an answer with nothing to rest on in the story's words for 'no support' (Russian), with no lines", () => {
    render(<LineAnswer answer={{ ...ANSWER, source: 'none', answer: 'Опоры нет: story и код об этом молчат.', lines: [] }} language="ru" />)
    const shown = screen.getByTestId('line-answer')
    expect(shown.dataset.source).toBe('none')
    expect(within(shown).getByText('опоры нет')).toBeTruthy()
  })

  it('keeps the progress bar of a running question when other lines are selected; the answer closes no other field', async () => {
    const code = await atCodeStep()
    selectLines(code, 11, 11)
    fireEvent.change(await screen.findByRole('textbox', { name: 'Вопрос о строке 11' }), { target: { value: 'Why?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Спросить' }))
    await screen.findByTestId('line-question-progress')
    // The field replaced the single <pre> by runs of them: the selection is made in the code as it is now.
    const now = await screen.findByTestId('md-story-code')
    expect(now).not.toBe(code)
    selectLines(now, 13, 14)
    const askButton = screen.getByRole('button', { name: 'Задать вопрос' })
    expect(askButton.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(askButton)
    expect(screen.getByTestId('line-question-progress').dataset.state).toBe('running')
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.getByTestId('story-view').querySelector('[data-line="13"]')?.getAttribute('data-selected')).toBeNull()
    await act(async () => answer({ ok: true, value: { status: 'answer', answer: { ...ANSWER, about: { ...ANSWER.about, from: 11, to: 11 } } } }))
    expect(await screen.findByTestId('line-answer')).toBeTruthy()
    // Now the lines can be asked about again.
    expect(screen.getByRole('button', { name: 'Задать вопрос' }).getAttribute('aria-disabled')).toBeNull()
  })

  it('Cancel and Esc give the focus back to «Ask a question»', async () => {
    await atCodeStep()
    const askButton = screen.getByRole('button', { name: 'Задать вопрос' })
    fireEvent.click(askButton)
    fireEvent.click(await screen.findByRole('button', { name: 'Отмена' }))
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(document.activeElement).toBe(askButton)
    fireEvent.click(askButton)
    const field = await screen.findByRole('textbox', { name: 'Вопрос о строках 10–15' })
    // Not the Esc that drops what an input method was writing (worfy-polish ticket 530).
    fireEvent.keyDown(field, { key: 'Escape', isComposing: true })
    expect(field.isConnected).toBe(true)
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(document.activeElement).toBe(askButton)
  })

  it('shows the kept answers of this step only, and marks one asked about an earlier text of the story', async () => {
    kept = {
      digest: DIGEST,
      answers: [
        { ...ANSWER, question: 'Of this step, this text' },
        { ...ANSWER, question: 'Of another step', about: { ...ANSWER.about, step: 3 } },
        { ...ANSWER, question: 'Of this step, an earlier text', digest: 'c'.repeat(64) },
      ],
    }
    await atCodeStep()
    const shown = await screen.findAllByTestId('line-answer')
    expect(shown.map((one) => one.querySelector('.w-line-answer__question')?.textContent)).toEqual(['Of this step, this text', 'Of this step, an earlier text'])
    expect(shown[0]!.dataset.earlier).toBeUndefined()
    expect(shown[1]!.dataset.earlier).toBe('true')
    expect(shown[1]!.textContent).toContain('Вопрос задан к прежнему тексту story')
  })

  it('keeps an answer on its step when a chapter before it becomes ready: it names the Ticket and the step inside it', async () => {
    // Asked while chapter 03 was not ready: the step of chapter 04 was then the first of the Epic. Now 03 is ready, and
    // the same step is the third; the answer stays on it, after its line, and on no step of chapter 03.
    kept = { digest: DIGEST, answers: [{ ...ANSWER, question: 'Why cents?', about: { ticket: '04', step: 1, path: 'src/cart.ts', from: 13, to: 13 } }] }
    const epic = storySchema.parse({ kind: 'epic', header: { epic: 'demo-cart', language: 'ru' }, ...(JSON.parse(readFileSync(join(FIXTURES, 'epic-ru.json'), 'utf8')) as object) })
    render(<StoryView story={epic} codeOf={storyOwnCode} projectId="project-1" />)
    const view = screen.getByTestId('story-view')
    const next = () => fireEvent.click(screen.getByRole('button', { name: 'Next screen' }))
    next()
    await screen.findByTestId('md-story-code')
    expect(screen.getByTestId('story-code').dataset.path).toBe('src/money.ts')
    expect(screen.queryByTestId('line-answer')).toBeNull()
    next()
    next()
    await waitFor(() => expect(screen.getByTestId('story-code').dataset.path).toBe('src/cart.ts'))
    const shown = await screen.findByTestId('line-answer')
    expect(shown.textContent).toContain('Why cents?')
    expect(before(view.querySelector('[data-line="13"]')!, shown)).toBe(true)
    expect(before(shown, view.querySelector('[data-line="14"]')!)).toBe(true)
  })

  it('lists the answers about lines or a file the step no longer shows at its end, marked as asked about an earlier text', async () => {
    kept = {
      digest: DIGEST,
      answers: [
        { ...ANSWER, question: 'About a line that left the fragment', about: { ...ANSWER.about, from: 40, to: 41 } },
        { ...ANSWER, question: 'About a file the step no longer quotes', about: { ...ANSWER.about, path: 'src/gone.ts' } },
        { ...ANSWER, question: 'About a line it shows' },
      ],
    }
    const code = await atCodeStep()
    const inCode = await screen.findByTestId('story-code-answers')
    expect(within(inCode).getAllByTestId('line-answer').map((one) => [one.querySelector('.w-line-answer__question')?.textContent, one.dataset.earlier])).toEqual([
      ['About a line that left the fragment', 'true'],
    ])
    expect(within(inCode).getByText('Вопрос задан к прежнему тексту story')).toBeTruthy()
    const atEnd = screen.getByTestId('story-step-answers')
    expect(within(atEnd).getAllByTestId('line-answer').map((one) => [one.querySelector('.w-line-answer__question')?.textContent, one.dataset.earlier])).toEqual([
      ['About a file the step no longer quotes', 'true'],
    ])
    // The one about a shown line stands after it, inside the code, unmarked.
    const inline = within(screen.getByTestId('md-story-code')).getByTestId('line-answer')
    expect(inline.textContent).toContain('About a line it shows')
    expect(inline.dataset.earlier).toBeUndefined()
    expect(code).toBeTruthy()
  })

  it('lists an answer about lines above the first line of the fragment after the code, marked as asked about an earlier text', async () => {
    // The fragment of the first code step shows lines 10–15; lines 5–6 lie above it, and no shown line can carry the answer.
    kept = {
      digest: DIGEST,
      answers: [{ ...ANSWER, question: 'About a line above the fragment', about: { ...ANSWER.about, from: 5, to: 6 } }],
    }
    await atCodeStep()
    const inCode = await screen.findByTestId('story-code-answers')
    expect(within(inCode).getAllByTestId('line-answer').map((one) => [one.querySelector('.w-line-answer__question')?.textContent, one.dataset.earlier])).toEqual([
      ['About a line above the fragment', 'true'],
    ])
    expect(within(inCode).getByText('Вопрос задан к прежнему тексту story')).toBeTruthy()
  })

  it('says so when an answer that rests on the code could not link its lines', () => {
    render(<LineAnswer answer={{ ...ANSWER, lines: [] }} language="en" />)
    expect(screen.getByTestId('line-answer').textContent).toContain('The quoted lines are not linked: git named no commit of the checkout.')
  })
})

// worfy-polish 201: in a window on a Linked machine the link waits 30 seconds for an answer, and an answer of the model
// takes longer. The question goes on there; the window follows it by its questionId and asks the model nothing again.
describe('a question whose answer the link lost (a window on a Linked machine)', () => {
  /** The stories.ask calls the window made, in order. */
  const asks = () => ipc.invoke.mock.calls.filter(([channel]) => channel === 'stories.ask').map(([, input]) => input as { questionId: string; follow?: true; question: string })
  /** Ends the last stories.ask call with the link's error. */
  const lose = (error: string) => act(async () => (answer as unknown as (result: { ok: false; error: string }) => void)({ ok: false, error }))

  async function asked(): Promise<void> {
    const code = await atCodeStep()
    selectLines(code, 11, 11)
    fireEvent.change(await screen.findByRole('textbox', { name: 'Вопрос о строке 11' }), { target: { value: 'Why?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Спросить' }))
    await screen.findByTestId('line-question-progress')
  }

  it('"did not answer in time": the bar stays, the window follows the same question, and its answer is shown — asked once', async () => {
    await asked()
    await lose('stories.ask: Mini did not answer in time')
    expect(screen.getByTestId('line-question-progress').dataset.state).toBe('running')
    // The link lost the second wait too: the window follows again.
    await waitFor(() => expect(asks()).toHaveLength(2))
    await lose('stories.ask: Mini did not answer in time')
    await waitFor(() => expect(asks()).toHaveLength(3))
    expect(screen.getByTestId('line-question-progress').dataset.state).toBe('running')
    const [first, ...followed] = asks()
    expect(first).not.toHaveProperty('follow')
    for (const one of followed) expect(one).toMatchObject({ questionId: first!.questionId, follow: true })
    // The lines of the question still under way reach the bar.
    act(() => listeners.forEach((listener) => listener({ storyId: first!.questionId, text: 'Read src/cart.ts' })))
    expect(screen.getByTestId('line-question-progress').textContent).toContain('Read src/cart.ts')

    await act(async () => answer({ ok: true, value: { status: 'answer', answer: { ...ANSWER, about: { ...ANSWER.about, from: 11, to: 11 } } } }))
    expect((await screen.findByTestId('line-answer')).textContent).toContain('A line with no items adds nothing.')
    expect(screen.queryByText(/did not answer in time/u)).toBeNull()
    expect(asks()).toHaveLength(3)
  })

  it('Stop after the link lost the answer stops the question, and the window shows it stopped', async () => {
    await asked()
    await lose('stories.ask: Mini did not answer in time')
    await waitFor(() => expect(asks()).toHaveLength(2))
    fireEvent.click(screen.getByRole('button', { name: 'Стоп' }))
    expect(ipc.invoke).toHaveBeenCalledWith('stories.stop', { storyId: asks()[0]!.questionId })
    await act(async () => answer({ ok: true, value: { status: 'stopped' } }))
    expect((await screen.findByTestId('line-question-progress')).dataset.state).toBe('stopped')
    expect(screen.queryByTestId('line-answer')).toBeNull()
  })

  it('the connection lost: an error in words, and the question stays in the field — at once or while following', async () => {
    await asked()
    await lose('stories.ask: Mini is unreachable')
    const field = await screen.findByRole('textbox', { name: 'Вопрос о строке 11' })
    expect((field as HTMLTextAreaElement).value).toBe('Why?')
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toBe('The connection to Mini was lost, and the answer did not come. Ask again when Mini is back.')
    expect(alert.textContent).not.toContain('stories.ask')
    expect(asks()).toHaveLength(1)
    expect(screen.queryByTestId('line-question-progress')).toBeNull()

    // Asked again: the error goes; the link answers in time no more, then the connection goes while the window follows.
    fireEvent.click(screen.getByRole('button', { name: 'Спросить' }))
    expect(screen.queryByRole('alert')).toBeNull()
    await lose('stories.ask: Mini did not answer in time')
    await waitFor(() => expect(asks()).toHaveLength(3))
    await lose('stories.ask: Mini is unreachable')
    expect(((await screen.findByRole('textbox', { name: 'Вопрос о строке 11' })) as HTMLTextAreaElement).value).toBe('Why?')
    expect(screen.getByRole('alert').textContent).toContain('The connection to Mini was lost')
  })

  it('under StrictMode (the dev build mounts twice) the window still follows after each lost answer', async () => {
    render(
      <StrictMode>
        <StoryView story={story()} codeOf={storyOwnCode} projectId="project-1" />
      </StrictMode>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Next screen' }))
    selectLines(await screen.findByTestId('md-story-code'), 11, 11)
    fireEvent.change(await screen.findByRole('textbox', { name: 'Вопрос о строке 11' }), { target: { value: 'Why?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Спросить' }))
    await screen.findByTestId('line-question-progress')
    await lose('stories.ask: Mini did not answer in time')
    await waitFor(() => expect(asks()).toHaveLength(2))
    await lose('stories.ask: Mini did not answer in time')
    await waitFor(() => expect(asks()).toHaveLength(3))
    expect(asks()[2]).toMatchObject({ questionId: asks()[0]!.questionId, follow: true })
  })

  it('a field no longer on screen follows the question no more', async () => {
    await asked()
    await lose('stories.ask: Mini did not answer in time')
    await waitFor(() => expect(asks()).toHaveLength(2))
    cleanup()
    await lose('stories.ask: Mini did not answer in time')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(asks()).toHaveLength(2)
  })

  it("a failure of the question's own is shown as before, with no second call", async () => {
    await asked()
    await lose('stories.ask failed: the store is broken')
    expect((await screen.findByTestId('line-question-progress')).dataset.state).toBe('failed')
    expect(asks()).toHaveLength(1)
  })
})

describe('the code block of a story with and without something after a line', () => {
  const block = '```story from=10 key=11\nfirst\nsecond\nthird\n```'

  it('is one <pre> when nothing stands after a line, and runs of <pre> with the aside between them otherwise', () => {
    const { unmount } = render(<Markdown text={block} story />)
    expect(screen.getByTestId('md-story-code').tagName).toBe('PRE')
    unmount()
    render(<Markdown text={block} story storyAside={(line) => (line === 11 ? <span data-testid="aside">after 11</span> : null)} />)
    const runs = screen.getByTestId('md-story-code')
    expect(runs.tagName).toBe('DIV')
    expect(runs.querySelectorAll('pre')).toHaveLength(2)
    const aside = screen.getByTestId('aside')
    expect(before(runs.querySelector('[data-line="11"]')!, aside)).toBe(true)
    expect(before(aside, runs.querySelector('[data-line="12"]')!)).toBe(true)
  })
})
