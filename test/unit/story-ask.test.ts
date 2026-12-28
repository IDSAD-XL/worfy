// The answer of the invisible agent to a question about lines of a Code story (worfy-code-stories ticket 12,
// src/main/stories/ask.ts): an answer that does not fit its schema is a failure with the reason, and a Stop while the
// agent answers keeps nothing. The Vendor is stood in.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { ENDED_KEPT } from '../../src/main/followed-calls'
import { readAskAnswer, StoryAsker, type StoryAskerDeps } from '../../src/main/stories/ask'
import { maskQuestion } from '../../src/main/stories/ask-masking'
import { DEFAULT_MASKING } from '../../src/shared/projects/action-templates'
import { storySchema, type Story } from '../../src/shared/stories/schema'
import type { Capabilities } from '../../src/shared/vendors/capabilities'

const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'code-story-answers')
const HEAD = 'a'.repeat(40)
const STORY: Story = storySchema.parse({
  kind: 'pr',
  header: { title: 'Cart total in cents', epic: 'demo-cart', ticket: '04', pr: 212, language: 'ru', commit: HEAD },
  ...(JSON.parse(readFileSync(join(FIXTURES, 'pr-ru.json'), 'utf8')) as object),
})

describe('the answer of the invisible agent', () => {
  it('refuses an answer that does not fit its schema, with the reason', () => {
    const missing = readAskAnswer({ answer: 'x', lines: [] })
    expect(missing).toMatchObject({ ok: false })
    expect(!missing.ok && missing.reason).toMatch(/source/u)
    const unsupported = readAskAnswer({ answer: 'x', source: 'none', lines: [{ path: 'src/cart.ts', from: 1, to: 2 }] })
    expect(!unsupported.ok && unsupported.reason).toMatch(/no lines/u)
    const outside = readAskAnswer({ answer: 'x', source: 'code', lines: [{ path: '../secret.txt', from: 1, to: 1 }] })
    expect(!outside.ok && outside.reason).toMatch(/inside the checkout/u)
    expect(readAskAnswer({ answer: 'x', source: 'code', lines: [{ path: 'src/cart.ts', from: 3, to: 4 }] })).toEqual({ ok: true, answer: { answer: 'x', source: 'code', lines: [{ path: 'src/cart.ts', from: 3, to: 4 }] } })
  })

  const can = { oneShotToolFree: true, unsupported: {} } as unknown as Capabilities
  const request = {
    questionId: 'q-1',
    folder: '/checkout',
    dataDir: '/data',
    projectId: 'p1',
    key: 'demo-cart/stories/04-cart-total.md',
    vendor: 'claude' as const,
    story: STORY,
    about: { ticket: '04', step: 2, path: 'src/cart.ts', from: 13, to: 14 },
    code: 'x',
    question: 'Why?',
  }
  const mask: StoryAskerDeps['mask'] = (_request, texts, check) => maskQuestion('/checkout', () => ({ ...DEFAULT_MASKING, ownWords: [] }), texts, check, () => Promise.resolve(null))
  const material = () => Promise.resolve({ diff: null, prText: null, ticket: null, verdicts: [], missing: [] })

  it('answers a failure with the reason for an answer that does not fit, and keeps nothing', async () => {
    const save = vi.fn()
    const asker = new StoryAsker({
      oneShot: () => () => Promise.resolve({ text: '', structured: { answer: 'x' } }),
      capabilities: () => Promise.resolve(can),
      runDir: () => join(FIXTURES, 'no-such-run-dir-is-made-here'),
      material,
      mask,
      commit: () => Promise.resolve(HEAD),
      save,
      mkdir: () => undefined,
    })
    const outcome = await asker.ask(request, () => undefined)
    expect(outcome.status).toBe('failed')
    expect(outcome.status === 'failed' && outcome.reason).toMatch(/^The answer does not fit: .*source/u)
    expect(save).not.toHaveBeenCalled()
  })

  it('keeps nothing when it is stopped while the agent answers', async () => {
    const save = vi.fn()
    let started: () => void = () => undefined
    const running = new Promise<void>((resolve) => (started = resolve))
    const asker = new StoryAsker({
      oneShot: () => (_prompt, options) =>
        new Promise((resolve) => {
          started()
          // The agent answers anyway once it is stopped: the answer comes too late to be kept.
          options.signal?.addEventListener('abort', () => resolve({ text: '', structured: { answer: 'late', source: 'story', lines: [] } }))
        }),
      capabilities: () => Promise.resolve(can),
      runDir: () => '/run',
      material,
      mask,
      commit: () => Promise.resolve(HEAD),
      save,
      mkdir: () => undefined,
    })
    const outcome = asker.ask(request, () => undefined)
    await running
    expect(asker.stop('q-1')).toBe(true)
    await expect(outcome).resolves.toEqual({ status: 'stopped' })
    expect(save).not.toHaveBeenCalled()
    expect(asker.stop('q-1')).toBe(false)
  })

  it('answers Stopped, not Failed, when the Vendor rejects on Stop, as the Claude driver does', async () => {
    const save = vi.fn()
    let started: () => void = () => undefined
    const running = new Promise<void>((resolve) => (started = resolve))
    const asker = new StoryAsker({
      oneShot: () => (_prompt, options) =>
        new Promise((_resolve, reject) => {
          started()
          options.signal?.addEventListener('abort', () => reject(new Error('the request was stopped')))
        }),
      capabilities: () => Promise.resolve(can),
      runDir: () => '/run',
      material,
      mask,
      commit: () => Promise.resolve(HEAD),
      save,
      mkdir: () => undefined,
    })
    const outcome = asker.ask(request, () => undefined)
    await running
    expect(asker.stop('q-1')).toBe(true)
    await expect(outcome).resolves.toEqual({ status: 'stopped' })
    expect(save).not.toHaveBeenCalled()
  })

  it('takes a Stop while it still reads what the Vendor can do: nothing is asked, nothing kept', async () => {
    const save = vi.fn()
    const oneShot = vi.fn()
    let answerCapabilities: (value: Capabilities) => void = () => undefined
    const asker = new StoryAsker({
      oneShot: () => oneShot,
      capabilities: () => new Promise((resolve) => (answerCapabilities = resolve)),
      runDir: () => '/run',
      material,
      mask,
      commit: () => Promise.resolve(HEAD),
      save,
      mkdir: () => undefined,
    })
    const outcome = asker.ask(request, () => undefined)
    expect(asker.stop('q-1')).toBe(true)
    answerCapabilities(can)
    await expect(outcome).resolves.toEqual({ status: 'stopped' })
    expect(oneShot).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
  })

  // worfy-polish 201: a window on a Linked machine loses the answer when the link stops waiting; it follows the question
  // by its id, and the model is not asked again.
  it('follows a question by its id: while it runs, its end; after its end, how it ended; an unknown id, none', async () => {
    const save = vi.fn()
    let reply: (value: { text: string; structured: unknown }) => void = () => undefined
    let started: () => void = () => undefined
    const running = new Promise<void>((resolve) => (started = resolve))
    const oneShot = vi.fn(
      () =>
        new Promise<{ text: string; structured: unknown }>((resolve) => {
          reply = resolve
          started()
        }),
    )
    const asker = new StoryAsker({ oneShot: () => oneShot, capabilities: () => Promise.resolve(can), runDir: () => '/run', material, mask, commit: () => Promise.resolve(HEAD), save, mkdir: () => undefined })
    expect(asker.follow('q-1')).toBeNull()
    const asked = asker.ask(request, () => undefined)
    const followed = asker.follow('q-1')
    expect(followed).not.toBeNull()
    await running
    reply({ text: '', structured: { answer: 'Cents keep the sum exact.', source: 'story', lines: [] } })
    const outcome = await asked
    expect(outcome).toMatchObject({ status: 'answer', answer: { answer: 'Cents keep the sum exact.' } })
    await expect(followed).resolves.toEqual(outcome)
    // Ended: followed again, the same outcome, and nothing asked or kept a second time.
    await expect(asker.follow('q-1')).resolves.toEqual(outcome)
    expect(oneShot).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledTimes(1)
    expect(asker.follow('q-2')).toBeNull()
  })

  it('a Stop of a followed question ends it as stopped; the ends of only the last questions are kept', async () => {
    const asker = new StoryAsker({
      oneShot: () => (_prompt, options) => new Promise((_resolve, reject) => options.signal?.addEventListener('abort', () => reject(new Error('stopped')))),
      capabilities: () => Promise.resolve(can),
      runDir: () => '/run',
      material,
      mask,
      commit: () => Promise.resolve(HEAD),
      save: vi.fn(),
      mkdir: () => undefined,
    })
    void asker.ask(request, () => undefined)
    const followed = asker.follow('q-1')
    expect(asker.stop('q-1')).toBe(true)
    await expect(followed).resolves.toEqual({ status: 'stopped' })
    // The ends kept are bounded: once ENDED_KEPT questions more ended, the first one is not known any more.
    for (let index = 0; index < ENDED_KEPT; index++) {
      const id = `q-more-${String(index)}`
      const one = asker.ask({ ...request, questionId: id }, () => undefined)
      asker.stop(id)
      await one
    }
    expect(asker.follow('q-1')).toBeNull()
    // Exactly ENDED_KEPT are kept: the oldest of them still answers, as does the newest.
    await expect(asker.follow('q-more-0')).resolves.toEqual({ status: 'stopped' })
    await expect(asker.follow(`q-more-${String(ENDED_KEPT - 1)}`)).resolves.toEqual({ status: 'stopped' })
  })
})
