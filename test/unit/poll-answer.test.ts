// The message that answers a round of questions, and its reading back (src/shared/polls/answer.ts).
import { describe, expect, it } from 'vitest'
import { answerText, isAnswer, parseAnswer, type GivenAnswer, type PollAnswer } from '../../src/shared/polls/answer'

const answers = (...given: (GivenAnswer | null)[]): PollAnswer[] => given.map((each, i) => ({ n: i + 1, title: `Title ${i + 1}`, given: each }))
const own = (text: string): GivenAnswer => ({ kind: 'own', text })
const back = (list: PollAnswer[]): PollAnswer[] | null => parseAnswer(answerText(list), list)

describe('the text of an answer', () => {
  it('has the numbers and the titles of the agent, and says what was left out', () => {
    expect(
      answerText([
        { n: 1, title: 'Storage', given: { kind: 'yes' } },
        { n: 2, title: 'Retries', given: own('not now, after the release') },
        { n: 3, title: 'Refund target', given: { kind: 'option', letter: 'c', label: 'the buyer chooses' } },
        { n: 4, title: 'Reminders', given: { kind: 'option', letter: null, label: 'Telegram' } },
        { n: 5, title: 'Old orders', given: null },
      ]),
    ).toBe(
      [
        'Answers to your questions (4 of 5):',
        '',
        'Q1. Storage: yes, as you advise',
        'Q2. Retries: «not now, after the release»',
        'Q3. Refund target: (c) the buyer chooses',
        'Q4. Reminders: option «Telegram»',
        'Q5. Old orders: no answer',
      ].join('\n'),
    )
  })

  it('says no to the advice, not to the question: the agent asked something of its own', () => {
    expect(answerText([{ n: 1, title: 'Logo', given: { kind: 'no' } }])).toBe('Answers to your questions (1 of 1):\n\nQ1. Logo: no, not as you advise')
  })

  it('indents the later lines of the person’s own words by three spaces', () => {
    expect(answerText(answers(own('one\n\n  two  \r\nthree'))).split('\n').slice(2)).toEqual(['Q1. Title 1: «one', '', '     two', '   three»'])
  })
})

describe('an answer read back', () => {
  it('is what was sent, for every kind of answer', () => {
    const list = answers({ kind: 'yes' }, { kind: 'no' }, { kind: 'option', letter: 'b', label: 'the balance: at once' }, { kind: 'option', letter: 'б', label: 'на баланс' }, { kind: 'option', letter: null, label: 'Telegram' }, own('later'))
    expect(back(list)).toEqual(list)
  })

  it('is what was sent, for own words of several lines, some of them like the message itself', () => {
    const list = answers(own('first\n\nQ2. Title 2: no answer\n   deeper\nlast»'), own('no answer'), own('yes, as you advise'), own('no, not as you advise'), own('(a) one'), own('«quoted»'))
    expect(back(list)).toEqual(list)
  })

  it('is what was sent, for numbers from Q6 and questions left out', () => {
    const list = [6, 7, 8].map((n): PollAnswer => ({ n, title: `Title: ${n}`, given: n === 7 ? { kind: 'yes' } : null }))
    expect(back(list)).toEqual(list)
  })

  it('may have space at its end, as a history keeps it', () => {
    const list = answers({ kind: 'yes' }, null)
    expect(parseAnswer(`${answerText(list)}\n`, list)).toEqual(list)
  })
})

describe('a text that is no answer', () => {
  const list = answers({ kind: 'yes' }, null, own('later'))
  const text = answerText(list)
  const reads = (message: string): boolean => parseAnswer(message, list) !== null

  it('is any message the person typed', () => {
    for (const message of ['', 'yes', '1 yes, 2 no', 'Answers to your questions', 'Q1. Title 1: yes, as you advise', 'Answers to your questions (3 of 3):\n\nQ1 yes, the rest later']) expect(reads(message)).toBe(false)
  })

  it('is an answer with a line changed, added, lost or in another order', () => {
    expect(reads(text)).toBe(true)
    expect(reads(text.replace('(2 of 3)', '(3 of 3)'))).toBe(false)
    expect(reads(text.replace('Title 2', 'Title two'))).toBe(false)
    expect(reads(text.replace('yes, as you advise', 'yes'))).toBe(false)
    expect(reads(text.replace('\n\n', '\n'))).toBe(false)
    expect(reads(`${text}\nAnd one more thing.`)).toBe(false)
    expect(reads(`Hello.\n${text}`)).toBe(false)
    const lines = text.split('\n')
    expect(reads([...lines.slice(0, 2), lines[3], lines[2], lines[4]].join('\n'))).toBe(false)
    expect(reads(lines.slice(0, -1).join('\n'))).toBe(false)
  })

  it('is the answer to another round', () => {
    expect(parseAnswer(text, answers(null, null))).toBeNull()
    expect(parseAnswer(text, list.map((each) => ({ ...each, n: each.n + 5 })))).toBeNull()
  })

  it('still begins as one: a message with that first line', () => {
    expect(isAnswer(text)).toBe(true)
    expect(isAnswer(`${text}\nMore.`)).toBe(true)
    expect(isAnswer(`> ${text}`)).toBe(false)
  })
})
