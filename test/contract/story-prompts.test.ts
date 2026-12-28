// The requests of a Code story as they were before Masking came to them (worfy-polish ticket 563): with Masking off the text
// of a build and of a question is the same byte for byte. The expected texts in test/fixtures/story-prompts/ were written by
// the code before that ticket.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { StoryInput } from '../../src/shared/ipc/stories'
import { storySchema } from '../../src/shared/stories/schema'
import { askPrompt, type AskRequest } from '../../src/main/stories/ask'
import { storyPrompt } from '../../src/main/stories/one-shot'

const FIXTURES = join(import.meta.dirname, '..', 'fixtures')
const HEAD = 'a'.repeat(40)
const FOLDER = '/work/demo-cart'

const pr: StoryInput = {
  kind: 'pr',
  header: { title: 'Cart total in cents', epic: 'demo-cart', ticket: '04', pr: 212, language: 'en', commit: HEAD },
  diff: 'diff --git a/.env b/.env\n+DB_PASSWORD=Kq9x7Wz2pLm\n',
  prText: 'Cart total in cents\n\nAsk anna@example.com',
  ticket: { file: '04-cart-total.md', text: '# 04: Cart total in cents\n' },
  verdicts: ['VERIFIED: whole cents', 'REJECTED: a negative price'],
}
const bare: StoryInput = { ...pr, header: { ...pr.header, epic: null, ticket: null, language: 'ru' }, prText: '', ticket: null, verdicts: [] }
const epic: StoryInput = { kind: 'epic', header: { epic: 'demo-cart', language: 'en' }, spec: '# Demo cart\n\nThe spec text.', chapters: ['Ticket 03\nReady: yes', 'Ticket 04\nReady: no'], verdicts: ['VERIFIED'] }

const ask: AskRequest = {
  questionId: 'q-1',
  folder: FOLDER,
  dataDir: '/data',
  projectId: 'p1',
  key: 'demo-cart/stories/04-cart-total.md',
  vendor: 'claude',
  story: storySchema.parse({ kind: 'pr', header: pr.header, ...(JSON.parse(readFileSync(join(FIXTURES, 'code-story-answers', 'pr-en.json'), 'utf8')) as object) }),
  about: { ticket: '04', step: 2, path: 'src/cart.ts', from: 13, to: 14 },
  code: '    if (line.quantity <= 0) continue',
  question: 'Why skip a zero quantity?',
}
const material = { diff: pr.diff, prText: pr.prText, ticket: pr.ticket, verdicts: pr.verdicts, missing: ['Nothing is missing.'] }

describe('a request without Masking is the same byte for byte', () => {
  it.each([
    ['pr', () => storyPrompt(FOLDER, pr)],
    ['pr-bare', () => storyPrompt(FOLDER, bare)],
    ['epic', () => storyPrompt(FOLDER, epic)],
    ['ask', () => askPrompt(ask, material)],
  ])('%s', (name, made) => {
    expect(made()).toBe(readFileSync(join(FIXTURES, 'story-prompts', `${name}.txt`), 'utf8'))
  })
})
