// The words of a card of changes (src/shared/assistant/change-labels.ts, worfy-polish ticket 557): a setting is named as the
// window names it, whatever the model said; and what became of a card, as the conversation is told of it.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { chatPrompt } from '../../src/main/assistant/session/prompt'
import { SETTING_LABELS, settingLabel, valueWords } from '../../src/shared/assistant/change-labels'

const renderer = join(import.meta.dirname, '..', '..', 'src', 'renderer')
const source = readdirSync(renderer, { recursive: true, encoding: 'utf8' })
  .filter((file) => /\.tsx?$/u.test(file))
  .map((file) => readFileSync(join(renderer, file), 'utf8'))
  .join('\n')

it.each(Object.entries(SETTING_LABELS))('%s is named as in the window: %s', (_field, label) => {
  expect(source).toContain(label)
})

it('a field without a name of its own is named by its path, and a value reads as words', () => {
  expect(settingLabel(['masking', 'level'])).toBe('Masking level')
  expect(settingLabel(['someNew', 'fieldOfIt'])).toBe('Some new: field of it')
  expect([valueWords(true), valueWords(null), valueWords([]), valueWords(['a', 2]), valueWords('all', ['masking', 'level'])]).toEqual(['On', 'none', 'none', 'a, 2', 'all'])
  expect(valueWords('secretsContacts', ['masking', 'level'])).toBe('Secrets + contacts')
})

it('the next message tells what became of a card, as data and apart from what the wakes wrote', () => {
  const at = Date.UTC(2026, 11, 28, 9)
  const prompt = chatPrompt({
    wake: { id: 'wake-1', at, reason: 'message', items: [] } as unknown as Parameters<typeof chatPrompt>[0]['wake'],
    itemRecord: ({ id }) => ({ id }),
    message: 'and now?',
    news: [
      { at, reason: 'change', text: 'Accepted: Archive 2 Sessions' },
      { at, reason: 'interval', text: 'Nothing new' },
    ] as Parameters<typeof chatPrompt>[0]['news'],
    newsLeftOut: 0,
    memory: { changes: { changed: null, gone: [] } },
    start: null,
  })
  const [wakes, cards] = prompt.split('What the user did with the cards of changes')
  expect(wakes).toContain('Nothing new')
  expect(wakes).not.toContain('Archive 2 Sessions')
  expect(cards).toContain('"kind":"outside-text","source":"worfy: cards of this chat"')
  expect(cards).toContain('Accepted: Archive 2 Sessions')
})
