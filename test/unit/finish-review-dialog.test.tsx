// The Finish review dialog (worfy-pr-review ticket 11; src/renderer/pr-review/FinishReviewDialog.tsx) over a fake
// preload bridge that answers `prReview.check` and `prReview.submit` in the shape main sends them:
// - the verdict starts on Comment, whatever the agent suggested; «The agent suggests: …» beside it;
// - Approve and Request changes inactive on the person's own PR; Comment and Request changes inactive without a summary
//   and without comments;
// - every comment as it goes: `path:line`, its text, «by the agent» on the agent's; Remove keeps it out of the POST;
//   a comment not on a changed line keeps Submit inactive until it is removed;
// - the texts it opened with: a draft that changes meanwhile does not change what goes;
// - the head moved: «Your comments are on <a>; the head is <b>.» and Submit on <a>; a head that moved while it was open
//   comes back from main and is shown;
// - Enter does not submit, a click or ⌘↵ does — once;
// - the line of review-draft-lint: checked, or its findings, which keep Submit inactive.
// Every repository, login, sha and text is invented. Nothing here reaches GitHub.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcResult, WorfyBridge } from '../../src/shared/ipc/channels'
import { ms } from '../time-scale'
import { UNCONFIRMED, type PrReviewSubmitAnswer, type ReviewComment, type ReviewDraft } from '../../src/shared/ipc/pr-review'
import { pressEnter } from './press-enter'

const PROJECT = 'web-00000001'
const REPO = 'example-org/web'
const NUMBER = 77
const START = '3f2a9c1e5b7d4a6c8e0f1a2b3c4d5e6f7a8b9c0d'
const MOVED = '7d0e4b2c1a9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d'

const on = (line: number, body: string, over: Partial<ReviewComment> = {}): ReviewComment => ({ path: 'src/net/retry.ts', line, side: 'RIGHT', body, ...over })
const draftOf = (comments: { comment: ReviewComment; by: 'person' | 'agent' }[], over: Partial<ReviewDraft> = {}): ReviewDraft => ({
  schema: 1,
  repo: REPO,
  pr: NUMBER,
  startedOn: START,
  payload: { body: '', comments: comments.map((each) => each.comment) },
  anchors: comments.map((each) => ({ text: 'x', by: each.by })),
  viewed: {},
  state: 'draft',
  ...over,
})

interface Fake {
  calls: { channel: string; input: Record<string, unknown> }[]
}
let main: Fake

function preload(answers: { check?: (input: Record<string, unknown>) => { findings: string[]; reason: string | null }; submit?: (input: Record<string, unknown>) => PrReviewSubmitAnswer } = {}): void {
  const fake: Fake = { calls: [] }
  const answer = (channel: string, input: Record<string, unknown>): IpcResult<unknown> => {
    if (channel === 'prReview.check') return { ok: true, value: answers.check?.(input) ?? { findings: [], reason: null } }
    if (channel === 'prReview.submit') return { ok: true, value: answers.submit?.(input) ?? { outcome: 'submitted', reason: null, reviewUrl: `https://github.com/${REPO}/pull/${NUMBER}#pullrequestreview-1`, head: null, draft: null } }
    return { ok: true, value: null }
  }
  const bridge: WorfyBridge = {
    invoke: (channel, input) => {
      fake.calls.push({ channel, input: input as Record<string, unknown> })
      return Promise.resolve(answer(channel, input as Record<string, unknown>) as never)
    },
    on: () => 0,
    off: () => undefined,
  }
  main = fake
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
}

const calls = (channel: string): Record<string, unknown>[] => main.calls.filter((call) => call.channel === channel).map((call) => call.input)

beforeEach(() => {
  vi.resetModules()
})

afterEach(() => {
  cleanup()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const settle = () =>
  act(async () => {
    await new Promise((done) => setTimeout(done, 20))
  })

async function mount(draft: ReviewDraft, over: { head?: string; mine?: boolean; off?: number[] } = {}) {
  const { FinishReviewDialog } = await import('../../src/renderer/pr-review/FinishReviewDialog')
  const onSubmitted = vi.fn()
  const onClose = vi.fn()
  const onFailed = vi.fn()
  const props = { current: null as ReviewDraft | null, projectId: PROJECT, repo: REPO, number: NUMBER, head: over.head ?? START, mine: over.mine ?? false, off: new Set(over.off ?? []), onClose, onSubmitted, onFailed }
  const view = render(<FinishReviewDialog {...props} draft={draft} />)
  await waitFor(() => expect(calls('prReview.check').length).toBeGreaterThan(0))
  await settle()
  return { view, onSubmitted, onClose, onFailed, props, FinishReviewDialog }
}

const dialog = (): HTMLElement => screen.getByTestId('pr-review-finish-dialog')
const radio = (name: string): HTMLElement => within(dialog()).getByRole('radio', { name })
const submit = (): HTMLElement => within(dialog()).getByTestId('pr-review-submit')
const summary = (): HTMLTextAreaElement => within(dialog()).getByTestId('pr-review-summary') as HTMLTextAreaElement
const disabled = (element: HTMLElement): boolean => element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true'

describe('the Finish review dialog', () => {
  it('starts on Comment whatever the agent suggests, and says what it suggests', async () => {
    preload()
    await mount(draftOf([{ comment: on(2, 'A.'), by: 'agent' }], { suggestedEvent: 'REQUEST_CHANGES', agent: { sessionId: 's-1', state: 'done' } }))
    expect(radio('Comment').getAttribute('aria-checked')).toBe('true')
    expect(radio('Request changes').getAttribute('aria-checked')).toBe('false')
    expect(within(dialog()).getByTestId('pr-review-dialog-suggests').textContent).toContain('The agent suggests: Request changes')
    fireEvent.click(submit())
    await waitFor(() => expect(calls('prReview.submit')).toHaveLength(1))
    expect(calls('prReview.submit')[0]!.event).toBe('COMMENT')
  })

  it('without a suggestion there is no such line', async () => {
    preload()
    await mount(draftOf([{ comment: on(2, 'A.'), by: 'person' }]))
    expect(within(dialog()).queryByTestId('pr-review-dialog-suggests')).toBeNull()
  })

  it("on the person's own PR Approve and Request changes are inactive, with GitHub's rule as the reason", async () => {
    preload()
    await mount(draftOf([{ comment: on(2, 'A.'), by: 'person' }]), { mine: true })
    for (const name of ['Approve', 'Request changes']) {
      expect(disabled(radio(name)), name).toBe(true)
      expect(radio(name).getAttribute('title')).toBe('GitHub does not let you approve or request changes on your own pull request')
      fireEvent.click(radio(name))
    }
    expect(radio('Comment').getAttribute('aria-checked')).toBe('true')
    expect(disabled(radio('Comment'))).toBe(false)
  })

  it('Comment and Request changes are inactive without a summary and without comments; Approve is not', async () => {
    preload()
    await mount(draftOf([]))
    expect(disabled(submit())).toBe(true)
    expect(submit().getAttribute('title')).toBe('GitHub needs a summary or a comment for this verdict')
    fireEvent.click(radio('Request changes'))
    expect(disabled(submit())).toBe(true)
    fireEvent.click(radio('Approve'))
    expect(disabled(submit())).toBe(false)
    fireEvent.click(radio('Comment'))
    fireEvent.change(summary(), { target: { value: 'Looks good.' } })
    expect(disabled(submit())).toBe(false)
    fireEvent.click(submit())
    await waitFor(() => expect(calls('prReview.submit')).toHaveLength(1))
    expect(calls('prReview.submit')[0]).toMatchObject({ event: 'COMMENT', body: 'Looks good.', comments: [] })
  })

  it('lists every comment as it goes, «by the agent» on the agent’s; Remove keeps one out of the POST', async () => {
    preload()
    const mine = on(2, 'Mine.')
    const agents = on(5, 'The agent: cap it.', { start_line: 3, start_side: 'RIGHT' })
    const removed = on(8, 'The agent: not this one.')
    await mount(draftOf([{ comment: mine, by: 'person' }, { comment: agents, by: 'agent' }, { comment: removed, by: 'agent' }]))
    expect(within(dialog()).getByTestId('pr-review-dialog-count').textContent).toBe('3 comments will be posted on 3f2a9c1, exactly as below')
    const items = within(dialog()).getAllByTestId('pr-review-dialog-comment')
    expect(items.map((item) => within(item).getByTestId('pr-review-dialog-where').textContent)).toEqual(['src/net/retry.ts:2', 'src/net/retry.ts:3–5by the agent', 'src/net/retry.ts:8by the agent'])
    expect(items.map((item) => within(item).getByTestId('pr-review-dialog-body').textContent)).toEqual(['Mine.', 'The agent: cap it.', 'The agent: not this one.'])
    fireEvent.click(within(items[2]!).getByRole('button', { name: 'Remove' }))
    expect(within(dialog()).getByTestId('pr-review-dialog-count').textContent).toBe('2 comments will be posted on 3f2a9c1, exactly as below')
    fireEvent.click(submit())
    await waitFor(() => expect(calls('prReview.submit')).toHaveLength(1))
    expect(calls('prReview.submit')[0]).toEqual({ projectId: PROJECT, repo: REPO, number: NUMBER, event: 'COMMENT', body: '', comments: [mine, agents], removed: [removed], commit: START, head: START })
  })

  it('a comment not on a changed line keeps Submit inactive until it is removed', async () => {
    preload()
    await mount(draftOf([{ comment: on(2, 'On.'), by: 'person' }, { comment: on(40, 'Off.'), by: 'agent' }]), { off: [1] })
    const items = within(dialog()).getAllByTestId('pr-review-dialog-comment')
    expect(items[1]!.textContent).toContain('Not posted · not on a changed line')
    expect(disabled(submit())).toBe(true)
    fireEvent.click(within(items[1]!).getByRole('button', { name: 'Remove' }))
    expect(disabled(submit())).toBe(false)
  })

  it('keeps the texts it opened with: a draft changed meanwhile does not change what goes', async () => {
    preload()
    const draft = draftOf([{ comment: on(2, 'As shown.'), by: 'person' }], { payload: { body: 'Summary shown.', comments: [on(2, 'As shown.')] } })
    const { view, props, FinishReviewDialog } = await mount(draft)
    view.rerender(<FinishReviewDialog {...props} draft={draftOf([{ comment: on(2, 'Written later.'), by: 'agent' }], { payload: { body: 'Later.', comments: [on(2, 'Written later.')] } })} />)
    await settle()
    expect(summary().value).toBe('Summary shown.')
    fireEvent.click(submit())
    await waitFor(() => expect(calls('prReview.submit')).toHaveLength(1))
    expect(calls('prReview.submit')[0]).toMatchObject({ body: 'Summary shown.', comments: [on(2, 'As shown.')] })
  })

  it('the head moved: «Your comments are on <a>; the head is <b>.», Submit on <a>, the comments on <a>', async () => {
    preload()
    await mount(draftOf([{ comment: on(2, 'A.'), by: 'person' }]), { head: MOVED })
    expect(within(dialog()).getByTestId('pr-review-dialog-moved').textContent).toContain('Your comments are on 3f2a9c1; the head is 7d0e4b2.')
    expect(submit().textContent).toBe('Submit on 3f2a9c1')
    fireEvent.click(submit())
    await waitFor(() => expect(calls('prReview.submit')).toHaveLength(1))
    expect(calls('prReview.submit')[0]).toMatchObject({ commit: START, head: MOVED })
  })

  it('a head that moved while the dialog was open comes back from main and is shown; the next Submit names it', async () => {
    let first = true
    preload({
      submit: () => {
        const answer: PrReviewSubmitAnswer = first
          ? { outcome: 'refused', reason: 'Not submitted: the head of example-org/web#77 moved to 7d0e4b2 since the dialog opened. Look at it again', reviewUrl: null, head: MOVED, draft: null }
          : { outcome: 'submitted', reason: null, reviewUrl: 'https://github.com/x', head: null, draft: null }
        first = false
        return answer
      },
    })
    const { onSubmitted } = await mount(draftOf([{ comment: on(2, 'A.'), by: 'person' }]))
    expect(submit().textContent).toBe('Submit review')
    fireEvent.click(submit())
    await waitFor(() => expect(within(dialog()).getByTestId('pr-review-dialog-reason').textContent).toContain('moved to 7d0e4b2'))
    expect(submit().textContent).toBe('Submit on 3f2a9c1')
    expect(onSubmitted).not.toHaveBeenCalled()
    fireEvent.click(submit())
    await waitFor(() => expect(onSubmitted).toHaveBeenCalledTimes(1))
    expect(calls('prReview.submit')[1]).toMatchObject({ commit: START, head: MOVED })
  })

  it('Enter does not submit; ⌘↵ does, once; a second click while it runs posts nothing more', async () => {
    let release: () => void = () => undefined
    let asked = 0
    preload()
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy!
    const invoke = bridge.invoke
    // The answer of main waits until the test lets it go: Submit is running meanwhile.
    bridge.invoke = (channel, input) => {
      if (channel !== 'prReview.submit') return invoke(channel, input)
      asked += 1
      return new Promise((done) => (release = () => done(invoke(channel, input) as never)))
    }
    await mount(draftOf([{ comment: on(2, 'A.'), by: 'person' }]))
    fireEvent.keyDown(summary(), { key: 'Enter' })
    fireEvent.keyDown(submit(), { key: 'Enter' })
    await settle()
    expect(asked).toBe(0)
    fireEvent.keyDown(summary(), { key: 'Enter', metaKey: true })
    await settle()
    expect(asked).toBe(1)
    fireEvent.click(submit())
    fireEvent.keyDown(summary(), { key: 'Enter', metaKey: true })
    await settle()
    expect(asked).toBe(1)
    release()
    await settle()
    expect(calls('prReview.submit')).toHaveLength(1)
  })

  it('the line of review-draft-lint: checked; a finding keeps Submit inactive and says what it found', async () => {
    preload({ check: (input) => ({ findings: (input.body as string).includes('.scratch') ? ['body: .scratch ".scratch"'] : [], reason: null }) })
    await mount(draftOf([{ comment: on(2, 'A.'), by: 'person' }]))
    await waitFor(() => expect(within(dialog()).getByTestId('pr-review-dialog-lint').textContent).toBe('Checked: no workflow traces, no AI signature, no personal data'))
    fireEvent.change(summary(), { target: { value: 'See .scratch/notes.' } })
    await waitFor(() => expect(within(dialog()).getByTestId('pr-review-dialog-lint').textContent).toContain('body: .scratch ".scratch"'), { timeout: ms(3000) })
    expect(disabled(submit())).toBe(true)
  })

  it('a draft whose Submit GitHub did not confirm opens on the texts that went, locked: its verdict, its summary, no Remove', async () => {
    preload()
    const went = on(2, 'Cap the retries.')
    await mount(draftOf([{ comment: went, by: 'person' }], { error: `${UNCONFIRMED}: gh: Bad Gateway (HTTP 502)`, payload: { event: 'APPROVE', body: 'Ship it.', comments: [went] } }))
    expect(within(dialog()).getByTestId('pr-review-dialog-unfinished')).toBeTruthy()
    expect(radio('Approve').getAttribute('aria-checked')).toBe('true')
    expect(disabled(radio('Comment'))).toBe(true)
    expect(disabled(radio('Request changes'))).toBe(true)
    fireEvent.click(radio('Comment'))
    expect(radio('Approve').getAttribute('aria-checked')).toBe('true')
    expect(summary().value).toBe('Ship it.')
    expect(summary().readOnly).toBe(true)
    expect(within(dialog()).queryByRole('button', { name: 'Remove' })).toBeNull()
    fireEvent.click(submit())
    await waitFor(() => expect(calls('prReview.submit')).toHaveLength(1))
    expect(calls('prReview.submit')[0]).toEqual({ projectId: PROJECT, repo: REPO, number: NUMBER, event: 'APPROVE', body: 'Ship it.', comments: [went], commit: START, head: START })
  })

  it('a Submit that did not go through is told, once per answer; one GitHub took is not', async () => {
    const draft = draftOf([{ comment: on(1, 'One.'), by: 'person' }])
    const after = { ...draft, error: `${UNCONFIRMED}: gh: Bad Gateway (HTTP 502)` }
    const answers: PrReviewSubmitAnswer[] = [
      { outcome: 'failed', reason: after.error, reviewUrl: null, head: null, draft: after },
      { outcome: 'refused', reason: 'Not submitted: the draft cannot be read', reviewUrl: null, head: null, draft: null },
      { outcome: 'submitted', reason: null, reviewUrl: null, head: null, draft: null },
    ]
    preload({ submit: () => answers.shift()! })
    const { onFailed, onSubmitted } = await mount(draft)
    fireEvent.click(submit())
    await waitFor(() => expect(onFailed).toHaveBeenCalledTimes(1))
    await settle()
    fireEvent.click(submit())
    await waitFor(() => expect(onFailed).toHaveBeenCalledTimes(2))
    await settle()
    fireEvent.click(submit())
    await waitFor(() => expect(onSubmitted).toHaveBeenCalledTimes(1))
    expect(onFailed).toHaveBeenCalledTimes(2)
  })

  it('a Submit GitHub did not confirm locks the open dialog on the texts that went, with what was typed since beside them; a refusal of GitHub frees it (worfy-polish 354)', async () => {
    preload()
    const one = on(1, 'One.')
    const two = on(2, 'Two.')
    const draft = draftOf([{ comment: one, by: 'person' }, { comment: two, by: 'person' }])
    const { view, props, FinishReviewDialog } = await mount(draft)
    const show = (current: ReviewDraft | null) => view.rerender(<FinishReviewDialog {...props} draft={draft} current={current} />)
    fireEvent.change(summary(), { target: { value: 'Typed since.' } })
    // A change that locks nothing changes nothing here.
    show({ ...draft, payload: { body: 'Of the agent.', comments: [two] }, anchors: [draft.anchors[1]!] })
    expect(summary().value).toBe('Typed since.')
    expect(within(dialog()).getAllByTestId('pr-review-dialog-comment')).toHaveLength(2)
    const locked: ReviewDraft = { ...draft, error: `${UNCONFIRMED}: gh: Bad Gateway (HTTP 502)`, payload: { event: 'APPROVE', body: 'What went.', comments: [one] }, anchors: [draft.anchors[0]!] }
    show(locked)
    expect(within(dialog()).getByTestId('pr-review-dialog-unfinished').textContent).toContain('GitHub did not confirm this review')
    expect(summary().value).toBe('What went.')
    expect(summary().readOnly).toBe(true)
    expect(radio('Approve').getAttribute('aria-checked')).toBe('true')
    expect(within(dialog()).getAllByTestId('pr-review-dialog-comment')).toHaveLength(1)
    expect(within(dialog()).getByTestId('pr-review-typed-since').textContent).toContain('Typed since.')
    // A draft that cannot be read for a moment frees nothing.
    show(null)
    expect(summary().value).toBe('What went.')
    show({ ...draft, error: 'GitHub refused the review: Validation Failed', payload: { event: 'APPROVE', body: 'What went.', comments: [one, two] } })
    expect(within(dialog()).queryByTestId('pr-review-dialog-unfinished')).toBeNull()
    expect(within(dialog()).queryByTestId('pr-review-typed-since')).toBeNull()
    expect(summary().value).toBe('Typed since.')
    expect(summary().readOnly).toBe(false)
    expect(within(dialog()).getAllByTestId('pr-review-dialog-comment')).toHaveLength(2)
    expect(radio('Approve').getAttribute('aria-checked')).toBe('true')
  })

  it('while a Submit runs its own mark does not turn the dialog into one that did not finish; nothing typed since, nothing is said of it', async () => {
    preload()
    const draft = draftOf([{ comment: on(1, 'One.'), by: 'person' }])
    const { view, props, FinishReviewDialog, onFailed } = await mount(draft)
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy!
    const invoke = bridge.invoke
    const locked: ReviewDraft = { ...draft, error: `${UNCONFIRMED}: gh timed out`, payload: { event: 'COMMENT', body: 'Mine.', comments: draft.payload.comments } }
    let end = (): void => undefined
    bridge.invoke = ((channel, input) => (channel === 'prReview.submit' ? new Promise((done) => (end = () => done({ ok: true, value: { outcome: 'failed', reason: locked.error, reviewUrl: null, head: null, draft: locked } } as never))) : invoke(channel, input))) as WorfyBridge['invoke']
    fireEvent.change(summary(), { target: { value: 'Mine.' } })
    await settle()
    fireEvent.click(submit())
    view.rerender(<FinishReviewDialog {...props} draft={draft} current={locked} />)
    expect(within(dialog()).queryByTestId('pr-review-dialog-unfinished')).toBeNull()
    end()
    await waitFor(() => expect(onFailed).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(within(dialog()).getByTestId('pr-review-dialog-unfinished')).toBeTruthy())
    expect(within(dialog()).getByTestId('pr-review-dialog-reason').textContent).toContain(UNCONFIRMED)
    expect(summary().value).toBe('Mine.')
    expect(within(dialog()).queryByTestId('pr-review-typed-since')).toBeNull()
  })

  it('another summary typed while a Submit runs is handed on when GitHub took the review; the one that went is not', async () => {
    const { keepSummary, typedSummary } = await import('../../src/renderer/pr-review/review-store')
    for (const since of [null, 'Typed since.']) {
      preload()
      const { onSubmitted, view } = await mount(draftOf([{ comment: on(1, 'One.'), by: 'person' }]))
      fireEvent.change(summary(), { target: { value: 'What went.' } })
      await settle()
      fireEvent.click(submit())
      if (since !== null) keepSummary(PROJECT, REPO, NUMBER, { text: since, over: '' })
      await waitFor(() => expect(onSubmitted).toHaveBeenCalledTimes(1))
      expect(onSubmitted.mock.calls[0]![3]).toBe(since)
      expect(typedSummary(PROJECT, REPO, NUMBER)).toBeUndefined()
      view.unmount()
    }
  })

  it('Cancel closes without a POST', async () => {
    preload()
    const { onClose } = await mount(draftOf([{ comment: on(2, 'A.'), by: 'person' }]))
    fireEvent.click(within(dialog()).getByTestId('pr-review-dialog-cancel'))
    expect(onClose).toHaveBeenCalled()
    expect(calls('prReview.submit')).toEqual([])
  })
})

describe('the summary kept between two openings (worfy-polish 326)', () => {
  const agent = { sessionId: 's-1', state: 'done' as const }
  const comment = { comment: on(2, 'A.'), by: 'person' as const }
  const written = (body: string, over: Partial<ReviewDraft> = {}): ReviewDraft => draftOf([comment], { payload: { body, comments: [comment.comment] }, bodyBy: 'agent', agent, ...over })
  const type = (text: string) => fireEvent.change(summary(), { target: { value: text } })
  const cancel = (opened: { view: { unmount: () => void } }): void => {
    fireEvent.click(within(dialog()).getByTestId('pr-review-dialog-cancel'))
    opened.view.unmount()
  }
  const sent = async (): Promise<unknown> => {
    fireEvent.click(submit())
    await waitFor(() => expect(calls('prReview.submit')).toHaveLength(1))
    return calls('prReview.submit')[0]!.body
  }
  const note = (): HTMLElement | null => screen.queryByTestId('pr-review-agent-summary')

  it('Cancel on an empty summary keeps nothing: the summary the agent writes then is shown and goes', async () => {
    preload()
    cancel(await mount(draftOf([comment])))
    await mount(written('Agent: the retry never stops.'))
    expect(summary().value).toBe('Agent: the retry never stops.')
    expect(note()).toBeNull()
    expect(await sent()).toBe('Agent: the retry never stops.')
  })

  it('Cancel on an untouched summary keeps nothing: another review shows its own', async () => {
    preload()
    cancel(await mount(written('Old review: the retry never stops.')))
    await mount(written('New review: looks right now.', { startedOn: MOVED }), { head: MOVED })
    expect(summary().value).toBe('New review: looks right now.')
    expect(await sent()).toBe('New review: looks right now.')
  })

  it('a summary the person changed is given back after Cancel, and nothing is said of the text it was changed from', async () => {
    preload()
    const first = await mount(written('Agent: the retry never stops.'))
    type('The retry never stops, see line 2.')
    cancel(first)
    await mount(written('Agent: the retry never stops.'))
    expect(summary().value).toBe('The retry never stops, see line 2.')
    expect(note()).toBeNull()
  })

  it('a summary put back to the text of the draft is forgotten', async () => {
    preload()
    const first = await mount(draftOf([comment]))
    type('Mine.')
    type('')
    cancel(first)
    await mount(written('Agent: the retry never stops.'))
    expect(summary().value).toBe('Agent: the retry never stops.')
  })

  it("the person's summary and then the agent's own: both are seen, also after one more Cancel; Add puts the agent's below", async () => {
    preload()
    const first = await mount(draftOf([comment]))
    type('Mine: one question.')
    cancel(first)
    const second = await mount(written('Agent: the retry never stops.'))
    expect(summary().value).toBe('Mine: one question.')
    expect(note()?.textContent).toContain('Agent: the retry never stops.')
    cancel(second)
    const third = await mount(written('Agent: the retry never stops.'))
    expect(summary().value).toBe('Mine: one question.')
    expect(note()?.textContent).toContain('Agent: the retry never stops.')
    fireEvent.click(within(note()!).getByRole('button', { name: 'Add it to yours' }))
    expect(summary().value).toBe('Mine: one question.\n\nAgent: the retry never stops.')
    expect(note()).toBeNull()
    cancel(third)
    await mount(written('Agent: the retry never stops.'))
    expect(note()).toBeNull()
    expect(await sent()).toBe('Mine: one question.\n\nAgent: the retry never stops.')
  })

  it("a Submit GitHub refused left the person's own text in the draft: it is not shown as the agent's beside what they typed since", async () => {
    preload({ submit: () => ({ outcome: 'refused', reason: 'The head moved', reviewUrl: null, head: null, draft: null }) })
    const first = await mount(draftOf([comment]))
    type('First try.')
    expect(await sent()).toBe('First try.')
    await screen.findByTestId('pr-review-dialog-reason')
    type('Second try.')
    cancel(first)
    // Main keeps the texts of the Submit in the draft, as the person's.
    await mount(draftOf([comment], { payload: { body: 'First try.', comments: [comment.comment] }, bodyBy: 'person' }))
    expect(summary().value).toBe('Second try.')
    expect(note()).toBeNull()
  })

  it('the dialog going away without Cancel (the PR left the list) keeps the summary typed', async () => {
    preload()
    const first = await mount(draftOf([comment]))
    type('Mine: one question.')
    first.view.unmount()
    await mount(draftOf([comment]))
    expect(summary().value).toBe('Mine: one question.')
  })

  it('a Submit GitHub did not confirm opens on the texts that went, not on what was typed since', async () => {
    preload()
    const first = await mount(draftOf([comment]))
    type('Typed since.')
    cancel(first)
    await mount(draftOf([comment], { payload: { event: 'COMMENT', body: 'What went.', comments: [comment.comment] }, error: `${UNCONFIRMED}: gh timed out` }))
    expect(summary().value).toBe('What went.')
    expect(await sent()).toBe('What went.')
  })

  it('after a Submit GitHub took nothing is kept', async () => {
    preload()
    const first = await mount(draftOf([comment]))
    type('Mine: one question.')
    expect(await sent()).toBe('Mine: one question.')
    await waitFor(() => expect(first.onSubmitted).toHaveBeenCalledTimes(1))
    first.view.unmount()
    await mount(draftOf([comment]))
    expect(summary().value).toBe('')
  })
})

describe('the dialog by the keyboard (worfy-polish ticket 530)', () => {
  const TWO = [{ comment: on(2, 'A.'), by: 'agent' as const }, { comment: on(3, 'B.'), by: 'agent' as const }]
  const removes = (): HTMLElement[] => within(dialog()).queryAllByRole('button', { name: 'Remove' })

  it('the verdict is one Tab stop, the arrows choose it, and one that cannot be chosen stays unchosen', async () => {
    preload()
    const first = await mount(draftOf(TWO))
    expect(within(dialog()).getAllByRole('radio').filter((each) => each.tabIndex >= 0)).toEqual([radio('Comment')])
    act(() => radio('Comment').focus())
    fireEvent.keyDown(radio('Comment'), { key: 'ArrowRight' })
    await waitFor(() => expect(radio('Comment').getAttribute('aria-checked')).toBe('false'))
    const chosen = within(dialog()).getAllByRole('radio').find((each) => each.getAttribute('aria-checked') === 'true')
    expect(document.activeElement).toBe(chosen)
    first.view.unmount()

    await mount(draftOf(TWO), { mine: true })
    expect(['Approve', 'Request changes'].map((name) => radio(name).getAttribute('aria-disabled'))).toEqual(['true', 'true'])
    act(() => radio('Comment').focus())
    fireEvent.keyDown(radio('Comment'), { key: 'ArrowRight' })
    fireEvent.click(radio('Approve'))
    await settle()
    expect(radio('Comment').getAttribute('aria-checked')).toBe('true')
  })

  it('Remove gives the focus to the next comment, not to its Remove, and after the last one to the summary; a held Enter removes one', async () => {
    preload()
    await mount(draftOf(TWO))
    act(() => removes()[0]!.focus())
    pressEnter(5)
    expect(removes()).toHaveLength(1)
    expect(document.activeElement).toBe(removes()[0]!.closest('.w-pr-review-finish__item'))
    act(() => removes()[0]!.focus())
    pressEnter()
    expect(removes()).toEqual([])
    expect(document.activeElement).toBe(summary())
  })
})
