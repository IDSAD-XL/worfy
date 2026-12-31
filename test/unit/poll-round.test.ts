// The reader of a round of questions (src/shared/polls/round.ts, ADR-0131): what is a round and what stays text, which
// options become buttons, and the limits. The samples are in test/poll-samples.ts, all data invented.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { lookedThrough, MAX_LABEL, MAX_OPTIONS, MAX_QUESTIONS, parseRound, standsIn as standsInText, type PollQuestion, type Round } from '../../src/shared/polls/round'
import { roundWords } from '../../src/shared/polls/text'
import { good, near, SKILL_ROUND, TEMPLATE } from '../poll-samples'

function round(text: string): Round {
  const read = parseRound(text)
  if (read.kind === 'none') throw new Error(`not a round: ${read.reason}`)
  return read
}

const standsIn = (read: Round, text: string): boolean => {
  const seen = lookedThrough(text)
  return seen !== null && standsInText(read, seen)
}

/** One question with this body and advice. */
const one = (body: string, advice: string, title = 'Storage'): PollQuestion => round(`❓ **Q1** - **${title}**: ${body}\n\n➡️ ${advice}`).questions[0]!
const labels = (question: PollQuestion): string[] => question.options.map(({ label }) => label)
const question = (n: number): string => `❓ **Q${n}** - **Title ${n}**: Body ${n}?\n\n➡️ Advice ${n}.`
const kind = (text: string): string => parseRound(text).kind

describe('the samples of the check on models', () => {
  for (const sample of good) {
    it(`reads: ${sample.name}`, () => {
      const read = round(sample.text)
      expect(read.questions.map((each) => each.options.length)).toEqual(sample.options)
      if (sample.recommended !== undefined) expect(read.questions.map((each) => each.recommended)).toEqual(sample.recommended)
      expect(read.questions.filter((each) => each.advice === '')).toHaveLength(sample.noAdvice ?? 0)
      expect(read.tail.trim()).toBe(sample.tail ?? '')
    })
  }

  for (const sample of near) {
    it(`stays text: ${sample.name}`, () => {
      const read = parseRound(sample.text)
      const copy = read.kind === 'round' && (sample.foreign ?? []).some((text) => standsIn(read, text))
      // A Session that never called the skill is known by its history: test/unit/poll-read.test.ts.
      if (sample.skillCalled !== false) expect(read.kind === 'none' || copy).toBe(true)
    })
  }
})

describe('what a round is', () => {
  it('has the number, the title, the body and the advice of every question', () => {
    expect(round(SKILL_ROUND).questions).toEqual([
      { n: 1, title: 'Storage', lead: '', body: 'Where do the uploaded photos go?', after: '', options: [], listed: false, recommended: null, advice: 'S3, it survives a move of the server.' },
      { n: 2, title: 'Retries', lead: '', body: 'Do we retry a failed upload?', after: '', options: [], listed: false, recommended: null, advice: 'Yes, three times.' },
    ])
  })

  it('needs its question lines at the top level of the message', () => {
    expect(kind(SKILL_ROUND)).toBe('round')
    for (const [open, close] of [['```', '```'], ['````md', '````'], ['~~~', '~~~']]) expect(kind(`${open}\n${SKILL_ROUND}\n${close}`)).toBe('none')
    for (const start of ['> ', '- ', '1. ', '    ', '\t']) expect(kind(SKILL_ROUND.replaceAll('❓', `${start}❓`))).toBe('none')
    expect(kind(`> A note\n${SKILL_ROUND}`)).toBe('none')
  })

  it('needs the mark, the number and a bold title', () => {
    expect(kind(SKILL_ROUND.replaceAll('❓ ', ''))).toBe('none')
    expect(kind(SKILL_ROUND.replace('**Q1**', '**First**').replace('**Q2**', '**Second**'))).toBe('none')
    expect(kind(SKILL_ROUND.replace('**Storage**', 'Storage'))).toBe('none')
  })

  it('is all or nothing: one question line that does not read makes the message text', () => {
    expect(kind(`${SKILL_ROUND}\n\n❓ **Q3** - Logs: do we keep them?\n\n➡️ Yes.`)).toBe('none')
    expect(kind(`${SKILL_ROUND}\n\n- ❓ **Q3** - **Logs**: do we keep them?`)).toBe('none')
  })

  it('takes a question line under a heading mark, or with the mark in bold, for one that does not read', () => {
    for (const line of ['### ❓ **Q3** - **Logs**: do we keep them?', '**❓ Q3 - Logs**: do we keep them?']) expect(kind(`${SKILL_ROUND}\n\n${line}\n\n➡️ Yes.`)).toBe('none')
  })

  it('goes on after a line of code in three backticks: that is no fence', () => {
    const read = round([1, 2, 3, 4].map((n) => (n === 2 ? `❓ **Q2** - **Title 2**: Body 2?\n\n\`\`\`npm run build\`\`\`\n\n➡️ Advice 2.` : question(n))).join('\n\n'))
    expect(read.questions.map(({ n, advice }) => [n, advice])).toEqual([1, 2, 3, 4].map((n) => [n, `Advice ${n}.`]))
    expect(read.questions[1]!.body).toContain('```npm run build```')
  })

  it('has numbers that follow each other, from any first one', () => {
    expect(round(`${question(6)}\n\n${question(7)}`).questions.map(({ n }) => n)).toEqual([6, 7])
    expect(kind(`${question(1)}\n\n${question(3)}`)).toBe('none')
    expect(kind(`${question(2)}\n\n${question(1)}`)).toBe('none')
    expect(kind(`${question(1)}\n\n${question(1)}`)).toBe('none')
  })

  it('has an advice for one question at least', () => {
    expect(kind(SKILL_ROUND.replace('➡️ S3', 'S3'))).toBe('round')
    expect(kind(SKILL_ROUND.replaceAll('➡️ ', ''))).toBe('none')
  })

  it('is not the template of the skill', () => {
    expect(kind(TEMPLATE)).toBe('none')
    expect(kind(TEMPLATE.replace('<question title>', 'Storage'))).toBe('none')
    expect(kind(TEMPLATE.replace('<question title>', 'Storage').replace('<question body>', 'Where?'))).toBe('none')
  })

  it('takes a paragraph after the last advice as text after the round, not a list of the advice', () => {
    const list = round(`${question(1)}\n\n- because of this\n- and of that`)
    expect(list.questions[0]!.advice).toBe('Advice 1.\n\n- because of this\n- and of that')
    const after = round(`Before.\n\n${question(1)}\n\nAnswer as you like.\n`)
    expect(after.questions[0]!.advice).toBe('Advice 1.')
    expect([after.intro, after.tail]).toEqual(['Before.\n', 'Answer as you like.\n'])
    expect(after.source).toBe(question(1))
  })

  it('keeps the text between two questions, as what leads to the second one', () => {
    const read = round(`${question(1)}\n\n---\n\n## Money\n\n${question(2)}`)
    expect(read.questions.map(({ lead }) => lead)).toEqual(['', '## Money'])
  })

  it('knows where the text after the round stands in the message', () => {
    const text = `${question(1)}\n\n---\n\nThen run \`make\`.`
    expect(text.slice(round(text).tailAt)).toBe('Then run `make`.')
  })
})

describe('a copy of a round', () => {
  const read = round(SKILL_ROUND)

  it('is known by one question that stands word for word in what the Session read', () => {
    expect(standsIn(read, SKILL_ROUND)).toBe(true)
    expect(standsIn(read, 'notes\n12\t❓ **Q2** - **Retries**: Do we retry?')).toBe(true)
    expect(standsIn(read, 'Q1: Storage. Q2: Retries.')).toBe(true)
  })

  it('has the whole title, not the beginning of a longer word', () => {
    const logs = round('❓ **Q1** - **Log**: Which?\n\n➡️ Yes.')
    expect(standsIn(logs, 'Q1 - Logs: which?')).toBe(false)
    expect(standsIn(logs, 'FAQ1 Log')).toBe(false)
    expect(standsIn(logs, 'Q1 - Logs, then Q1 - Log.')).toBe(true)
    const numbers = round('❓ **Q1** - **Q3 - or Q4**: When?\n\n➡️ Q4.')
    expect(standsIn(numbers, '❓ **Q1** - **Q3 - or Q4**: When?')).toBe(true)
  })

  it('is not known by the words alone or by another number', () => {
    expect(standsIn(read, 'Storage and Retries are open')).toBe(false)
    expect(standsIn(read, '❓ **Q3** - **Storage**: Where?')).toBe(false)
  })
})

const SKILL_FILE = 'harness/skills/grilling/SKILL.md'
const fileOf = (path: string): string => readFileSync(join(import.meta.dirname, '../..', path), 'utf8').replaceAll('\r\n', '\n')

// Both files hold the format. An agent that shows them, in a code block or not, asks nothing.
describe('the files that describe the format', () => {
  for (const path of [SKILL_FILE, 'harness/evals/grill-with-docs-refunds/graders/round-of-questions.md']) {
    it(`${path} shown by the agent is no round`, () => {
      const file = fileOf(path)
      expect(kind(file)).toBe('none')
      expect(kind(`Here it is:\n\n\`\`\`\`\n${file}\n\`\`\`\``)).toBe('none')
      // The same with the fence of the file itself lost on the way: the example of the skill reads, and is known for a copy.
      const bare = parseRound(file.replaceAll('```', ''))
      expect(bare.kind === 'none' || standsIn(bare, file)).toBe(true)
    })
  }
})

// What the model is shown is what it writes: the example has to read as it stands (worfy-live-blocks ticket 14).
describe('the example round the agent is given', () => {
  it('of the skill: a choice with every option a button and the advised one marked, and a question of yes or no', () => {
    const example = /```\n(❓[\s\S]*?)\n```/.exec(fileOf(SKILL_FILE))?.[1] ?? ''
    const [choice, yesOrNo, ...more] = round(example).questions
    expect(more).toEqual([])
    expect(choice).toMatchObject({ n: 1, listed: true, recommended: 0, after: '' })
    expect(choice!.options.map(({ letter, label, note }) => [letter, label !== '', note !== ''])).toEqual([['a', true, true], ['b', true, true]])
    expect(choice!.body).not.toMatch(/\([a-h]\)/)
    expect(yesOrNo).toMatchObject({ n: 2, options: [], recommended: null, advice: expect.stringMatching(/^Yes\b/) as string })
    // As a message, with words around it.
    expect(round(`Two decisions are open.\n\n${example}\n\n---\n\nAnswer in any form.`).questions).toEqual(round(example).questions)
  })

  it('of the Assistant: the same two kinds', () => {
    const example = /^❓ \*\*Q1\*\*[\s\S]*?(?=\n\n- )/m.exec(fileOf('src/main/mcp/agent-instructions-chat-blocks.md'))?.[0] ?? ''
    const { questions } = round(example)
    expect(questions.map(({ options, listed, recommended }) => [options.length, listed, recommended])).toEqual([[2, true, 0], [0, false, null]])
  })
})

describe('options: the rows of the table in spec.md', () => {
  it('letters in a line', () => {
    const read = one('Where to: (a) the card, (b) the balance, or (c) the buyer chooses?', '(b), it is instant.')
    expect(read.options).toEqual([
      { letter: 'a', label: 'the card', note: '' },
      { letter: 'b', label: 'the balance', note: '' },
      { letter: 'c', label: 'the buyer chooses', note: '' },
    ])
    // The sentence keeps them: the buttons stand under it.
    expect([read.listed, read.recommended, read.body]).toEqual([false, 1, 'Where to: (a) the card, (b) the balance, or (c) the buyer chooses?'])
  })

  it('letters one a line: the buttons take their place, and what follows them stays after', () => {
    const read = one('What carries the jobs?\n\n- (a) **Postgres** — no new service\n- (b) **Redis** — faster\n\nBoth keep the order.', '(a). We have forty jobs a day.')
    expect(read).toMatchObject({ listed: true, body: 'What carries the jobs?', after: 'Both keep the order.', recommended: 0 })
    expect(read.options).toEqual([
      { letter: 'a', label: 'Postgres', note: 'no new service' },
      { letter: 'b', label: 'Redis', note: 'faster' },
    ])
  })

  it('Cyrillic letters', () => {
    const read = one('Кто выбирает?\n\nа) клиент\nб) система\nв) администратор', 'Вариант (б): быстрее.')
    expect(read.options.map(({ letter, label }) => [letter, label])).toEqual([['а', 'клиент'], ['б', 'система'], ['в', 'администратор']])
    expect(read.recommended).toBe(1)
  })

  it('letters that skip one or do not begin with the first are no options', () => {
    expect(one('Where to: (a) the card or (c) the balance?', '(a).').options).toEqual([])
    expect(one('See (b) and (c) of the plan?', '(b).').options).toEqual([])
  })

  it('one list without letters, after «:» or «?», when the advice begins with an item', () => {
    const list = '\n\n- **SMS**: costs money\n- **Telegram**: needs a bot'
    expect(one(`How do we remind?${list}`, '**Telegram**, most are there.')).toMatchObject({ listed: true, recommended: 1 })
    expect(one(`These are the ways:${list}`, 'Telegram.').options).toHaveLength(2)
    expect(one(`We remind the client.${list}`, 'Telegram.').options).toEqual([])
    expect(one(`How do we remind?${list}`, 'The bot is cheap.').options).toEqual([])
    expect(one(`How do we remind?${list}`, 'Telegram does not fit.').options).toEqual([])
    expect(one(`How do we remind?${list}\n\nAnd when?\n\n- today\n- tomorrow`, 'Telegram.').options).toEqual([])
  })

  it('a list of facts is no options', () => {
    expect(one('What we know:\n\n- 1 200 orders have no address\n- the export runs at night\n\nDo we fill them?', 'No, we ask.').options).toEqual([])
  })

  it('X or Y as the title, after a colon, or in bold, when the advice begins with X or with Y', () => {
    expect(labels(one('Where does the money go?', 'Balance, it is instant.', 'Card or balance?'))).toEqual(['Card', 'balance'])
    expect(labels(one('Where does the money go: card or balance?', 'Balance, it is instant.'))).toEqual(['card', 'balance'])
    expect(labels(one('Do we take **the card** or **the balance** here?', 'The card.'))).toEqual(['the card', 'the balance'])
    expect(labels(one('Where does the money go?', 'It depends.', 'Card or balance?'))).toEqual([])
  })

  it('X or Y inside a sentence is no options: where the first begins does not show', () => {
    expect(one('Should we stop the export or only warn?', 'Only warn.').options).toEqual([])
  })

  it('an option with a link or code of its own keeps its line in the text, and the button stands under it', () => {
    const read = one('Which one?\n\n- (a) see [the plan](https://example.com/plan)\n- (b) nothing', '(b).')
    expect(read.listed).toBe(false)
    expect(read.body).toContain('https://example.com/plan')
  })

  it('points under an option are no options, and neither are the options they stand under', () => {
    for (const body of [
      'Which?\n\n- **S3**\n  - costs money\n  - survives a move\n- **Disk**\n  - free\n  - goes with the server',
      'Which?\n\n1. **S3**\n   - costs money\n2. **Disk**\n   - free',
      'Which?\n\n- S3\n- disk\n    - free',
      'Which?\n\n- (a) **S3**\n  - costs money\n- (b) **Disk**',
      'Which?\n\n- (a) S3\n- (b) disk\n- or something else',
      'Which?\n\n- (a) S3\n- (b) disk\n  it has two sides\n  - free',
      'Which?\n\n- S3\n- disk\n* tape',
    ])
      expect(one(body, 'S3, it survives.')).toMatchObject({ options: [], body, after: '' })
    // An indent that all of them share is no second level.
    expect(labels(one('Which?\n\n  - S3\n  - disk', 'S3.'))).toEqual(['S3', 'disk'])
    expect(labels(one('Which?\n\n  - (a) S3\n  - (b) disk', '(a).'))).toEqual(['S3', 'disk'])
  })

  it('a code block or a quote of the question holds none, and stays whole', () => {
    for (const code of ['```\na) save\nb) quit\n```', '~~~\n- save\n- quit\n~~~', '> (a) save\n> (b) quit', '    (a) save\n    (b) quit']) {
      const body = `The menu is this:\n\n${code}\n\nDo we keep it?`
      for (const advice of ['(a).', 'Save.', 'Yes.']) expect(one(body, advice)).toMatchObject({ options: [], body, after: '' })
    }
    expect(one('Which: this?\n\n```\ncard or balance?\n```', 'Card.').options).toEqual([])
  })

  it('a code block beside the options stays in the text: before them, after them or between them', () => {
    const code = '```\na) x\n```'
    expect(one(`Look:\n\n${code}\n\nWhich?\n\n- (a) save\n- (b) quit\n\n${code}`, '(a).')).toMatchObject({ listed: true, body: `Look:\n\n${code}\n\nWhich?`, after: code })
    const between = `Which?\n\n- (a) save\n${code}\n- (b) quit`
    const read = one(between, '(a).')
    expect([labels(read), read.listed, read.body]).toEqual([['save', 'quit'], false, between])
  })

  it('facts with letters are no options: the question asks something else than which one', () => {
    expect(one('Two risks: (a) the photos leak, (b) the server dies. Do we fix both?', 'Yes, both.').options).toEqual([])
    expect(one('| (a) S3 | cheap |\n| (b) disk | free |\n\nWhich?', '(a).').options).toEqual([])
    // Asked before them, by the last of them, or after them by a letter.
    expect(one('Which?\n\n- (a) S3\n- (b) disk\n\nWe have both. Is it urgent?', 'Cheap first.').options).toHaveLength(2)
    expect(one('Which one: (a) S3 or (b) disk?', 'Cheap first.').options).toHaveLength(2)
    expect(one('Two ways are possible:\n\n- (a) S3\n- (b) disk\n\nDo we take «a»?', 'Yes, it is cheap.').options).toHaveLength(2)
  })

  it('two options with one name, or one without a name, are none', () => {
    expect(one('Do we say: (a) yes or (b) Yes?', '(a).').options).toEqual([])
    expect(one('Which: (a) or (b) disk?', '(b).').options).toEqual([])
  })

  it('the last option in a sentence ends with it, and without its question mark', () => {
    expect(labels(one('Which: (a) S3 or (b) disk? Both are there already.', '(b).'))).toEqual(['S3', 'disk'])
    expect(labels(one('Which: (a) S3 or (b) approx. five disks. Both are there.', '(b).'))).toEqual(['S3', 'approx. five disks'])
  })

  it('the advice marks the option it names, and none when it names several', () => {
    const ways = 'Which?\n\n(a) Phone\n(b) SMS\n(c) Push\n(d) Letter\n(e) E-mail'
    for (const [advice, place] of [
      ['E-mail: everybody has it.', 4],
      ['(b): cheap.', 1],
      ['b - cheap.', 1],
      ['Option b, it is cheap.', 1],
      ['(c) Push: instant.', 2],
      ['(b), not (a).', 1],
      ['SMS, a phone rings at night.', 1],
      ['(a), (b) and (c): all three.', null],
      ['(a) Phone, SMS: both.', null],
      ['(a), then (b).', null],
      ['a, b.', null],
      ['E-commerce comes later.', null],
      ['Phone, SMS: both.', null],
      ['(h), whatever it is.', null],
      ['A phone rings at night.', null],
    ] as const)
      expect([advice, one(ways, advice).recommended]).toEqual([advice, place])
    expect(one('How do we remind?\n\n- Phone\n- SMS', 'Phone, SMS: both.').options).toEqual([])
  })

  it('the advice names the option after other words: the options are there, and its letter is marked', () => {
    const ways = 'What we have:\n\n(a) Phone\n(b) SMS'
    for (const advice of ['Go with (b).', 'Go with (b) because it is cheap.', '\u0411\u0435\u0440\u0451\u043c (b): \u0431\u044b\u0441\u0442\u0440\u0435\u0435.', 'I would take (b). Unlike (a) it wakes nobody.'])
      expect([advice, labels(one(ways, advice)), one(ways, advice).recommended]).toEqual([advice, ['Phone', 'SMS'], 1])
    // One that marks none makes no options where nothing asks which one.
    for (const advice of ['Drop (a), nobody answers it.', 'Not (a): it rings at night.', 'We can live without (a).', 'Either (a) or (b) will do.', '(b) would cost more than we have.']) {
      expect([advice, one(ways, advice).options]).toEqual([advice, []])
      const asked = one('Which?\n\n(a) Phone\n(b) SMS', advice)
      expect([advice, labels(asked), asked.recommended]).toEqual([advice, ['Phone', 'SMS'], null])
    }
    expect(one(ways, 'It is cheap either way.').options).toEqual([])
    expect(one(ways, 'See rule (h).').options).toEqual([])
    const letters = '\u0427\u0442\u043e \u0435\u0441\u0442\u044c:\n\n\u0430) \u0422\u0435\u043b\u0435\u0444\u043e\u043d\n\u0431) SMS'
    expect(one(letters, '\u0411\u0435\u0440\u0451\u043c (\u0431): \u0431\u044b\u0441\u0442\u0440\u0435\u0435.').recommended).toBe(1)
    expect(one(letters, '\u0422\u043e\u043b\u044c\u043a\u043e \u043d\u0435 (\u0431).').recommended).toBeNull()
  })

  it('two letters without brackets, each after the word that says it is one, are two: none is marked (worfy-live-blocks ticket 06)', () => {
    const ways = 'Which?\n\n(a) Phone\n(b) SMS'
    const both = 'Какой?\n\nа) Телефон\nб) SMS'
    expect(['Take option a, option b later.', 'Option b now, variant a next year.', 'Go with (b), then option a.'].map((advice) => one(ways, advice).recommended)).toEqual([null, null, null])
    expect(one(both, 'Берём вариант а, вариант б позже.').recommended).toBeNull()
    // One alone, or set against the other, is marked as before.
    expect(['Take option b.', 'Take option b, not option a.', 'Option b: it is faster than option a.'].map((advice) => one(ways, advice).recommended)).toEqual([1, 1, 1])
    expect(one(both, 'Берём вариант б, а не вариант а.').recommended).toBe(1)
  })

  it('a letter inside the advice is marked only right after words that choose it, in English and in Russian', () => {
    const ways = 'Which?\n\n(a) Phone\n(b) SMS\n(c) Push'
    const both = 'Какой?\n\nа) Телефон\nб) SMS\nв) Push'
    for (const advice of [
      'Go with (b), it is cheap.',
      "Let's go with (b).",
      'I would go with (b) for now.',
      'I\u2019d take (b).',
      'We should pick option (b): cheap.',
      'Take (b) SMS, it is cheap.',
      'I recommend **(b)**.',
      'My pick is (b).',
      'Better (b).',
      'Not (a), but (b).',
      'Take (b) instead of (a).',
    ])
      expect([advice, one(ways, advice).recommended]).toEqual([advice, 1])
    for (const advice of ['Лучше (б): дешевле.', 'Берём (б), потом посмотрим.', 'Беру (б).', 'Я бы взял (б).', 'Советую вариант (б).', 'Возьмём (б), а не (а).', 'Не (а), а (б).', 'Выбираем (б), потому что дешевле.'])
      expect([advice, one(both, advice).recommended]).toEqual([advice, 1])
    // No list of words against it has to be whole: none of these chooses.
    for (const advice of [
      'Rule out (a).',
      'Reject (a).',
      'Everything but (a).',
      'We tried (a) and it failed.',
      "I don't think we need (a).",
      "Don't take (a).",
      'I would not take (a).',
      'If money allows, (a). Otherwise (b).',
      'If money allows, go with (a).',
      'Go with (a) if money allows.',
      'Take (a) off the list.',
      'Better (a) than nothing.',
      'Go with (a)? No.',
      'Go with (a) and (b).',
      '(a) for now is too expensive.',
      '(a) for now is out.',
      '(a) instead of (b) makes no sense.',
      '(a) rather than (b) would be a mistake.',
      '(a) and not (b) is what we tried.',
    ])
      expect([advice, labels(one(ways, advice)), one(ways, advice).recommended]).toEqual([advice, ['Phone', 'SMS', 'Push'], null])
    for (const advice of [
      'Отказаться от (а).',
      'Убрать (а).',
      'Исключить (а), дорого.',
      'Проблема (а) в цене.',
      'Нет смысла в (а).',
      'Дорого (а). Берём (б).',
      'Сейчас работает (а), он медленнее, чем (б).',
      'Не берём (а).',
      'Лучше (а) убрать.',
      'Лучше (а), чем ничего, но (б) дешевле.',
      '(а) пока не подходит.',
      '(а) пока рано.',
      '(а) пока не нужен, хватит SMS.',
      'Вариант (а) пока не потянем.',
      'Предлагаю (а) пока отложить.',
      'Лучше (а) пока не трогать.',
      '(а) вместо (б) не годится.',
      '(а) а не (б) мы уже пробовали.',
    ])
      expect([advice, one(both, advice).recommended]).toEqual([advice, null])
    // What the same words end with leaves the choice as it is.
    for (const advice of ['(b) for now.', '(b) for now, it is cheap.', '(b) for now: it is cheap.', '(b) instead of (a).', 'Go with (b) rather than (a), it is cheap.', '(b) instead of (a) because it is cheap.', '(b) and not (a)!'])
      expect([advice, one(ways, advice).recommended]).toEqual([advice, 1])
    for (const advice of ['(б) пока.', 'Берём (б) пока, потом посмотрим.', '(б) вместо (а).', '(б) вместо (а), дешевле.', 'Берём (б) а не (а), потому что дешевле.', '(б) вместо (а) потому что дешевле.', '(б) так как дешевле.'])
      expect([advice, one(both, advice).recommended]).toEqual([advice, 1])
  })

  it('a letter in the advice makes no options of facts the question does not choose among', () => {
    for (const [body, advice] of [
      ['Два риска: (а) утекут фото, (б) упадёт сервер. Чиним оба?', 'Оба, начать с (а).'],
      ['Два риска: (а) утекут фото, (б) упадёт сервер. Чиним оба?', 'Чиним оба, (а) первым.'],
      ['Two risks: (a) the photos leak, (b) the server dies. Do we fix both?', 'Both: (a) today, (b) next week.'],
    ] as const)
      expect([advice, one(body, advice)]).toMatchObject([advice, { options: [], recommended: null, body, after: '' }])
  })

  it('advice that begins with yes keeps the options of a question that asks which one and nothing after them', () => {
    for (const advice of ['Yes, (b): it is cheap.', 'Да, (b).', 'No, (b).']) expect([advice, labels(one('Which?\n\n- (a) Phone\n- (b) SMS', advice))]).toEqual([advice, ['Phone', 'SMS']])
    expect(labels(one('Which?\n\n- (a) Phone\n- (b) SMS\n\nBoth are there.', 'Yes, (b).'))).toEqual(['Phone', 'SMS'])
  })

  it('advice that begins with yes or no makes no choice out of facts with letters: the question keeps Yes', () => {
    for (const [body, advice] of [
      ['Two risks: (a) the photos leak, (b) the server dies. Do we fix both?', 'Yes, start with (a).'],
      ['Two risks: (a) the photos leak, (b) the server dies. Do we fix both?', 'No: (b) is rare.'],
      ['Два риска: (а) утекут фото, (б) упадёт сервер. Чиним оба?', 'Да, но (а) важнее.'],
      ['Два риска: (а) утекут фото, (б) упадёт сервер. Чиним оба?', 'Нет, хватит (а).'],
      ['What changes:\n\n- (a) the list\n- (b) the card\n\nOK for you?', 'Yes, (b) is the main one.'],
      ['What changes?\n\n- (a) the list\n- (b) the card\n\nOK for you?', '**Yes** (b) is the main one.'],
      ['What changes?\n\n- (a) the list\n- (b) the card\n\nOK for you?', 'Yes.'],
    ] as const)
      expect([advice, one(body, advice)]).toMatchObject([advice, { options: [], recommended: null, body, after: '' }])
    // «No» of something is no such answer.
    expect(one('Which?\n\n(a) Phone\n(b) SMS\n\nOr is it early?', 'No difference between (a) and (b).').options).toHaveLength(2)
  })

  it('another option in the first sentence of the advice: none is marked, but for one it is set against', () => {
    const ways = 'Which?\n\n(a) Phone\n(b) SMS\n(c) Push'
    for (const [advice, place] of [
      ['(a), plus (b).', null],
      ['(a) as the first step, (c) in a year.', null],
      ['(a): the first step, (c) in a year.', null],
      ['(a) & (b).', null],
      ['Phone, plus SMS.', null],
      ['Phone with SMS.', null],
      ['(b), not (a).', 1],
      ['(b): faster than (a).', 1],
      ['(b) instead of (a).', 1],
      ['(b). Then (c) in a year.', 1],
    ] as const)
      expect([advice, one(ways, advice).recommended]).toEqual([advice, place])
  })

  it('a question mark that stands apart asks too, and so do the marks of other scripts', () => {
    const ways = '\n\n(a) Phone\n(b) SMS'
    const advice = 'Whatever is cheap.'
    for (const body of [`Which one ?${ways}`, `Which one\uff1f${ways}`, `Which one\u061f${ways}`, `The ways:${ways} ?`, `The ways:${ways}\n\n?`, `The ways:${ways}\uff1f`, 'Is it (a) Phone or (b) SMS ? Both are there.'])
      expect([body, labels(one(body, advice))]).toEqual([body, ['Phone', 'SMS']])
    expect(labels(one('\u9009\u54ea\u4e2a\uff1a\n\n- SMS\n- Push', 'SMS\uff0c\u4fbf\u5b9c\u3002'))).toEqual(['SMS', 'Push'])
    expect(one('Which?\n\n(a) Phone\n(b) SMS', '(b)\uff1a\u4fbf\u5b9c\u3002').recommended).toBe(1)
    expect(one('Which?\n\n(a) Phone\n(b) SMS', '(a)\u3001(b)\u3002').recommended).toBeNull()
    expect(labels(one('Which: (a) Phone\uff0c(b) SMS\u3002', '(a).'))).toEqual(['Phone', 'SMS'])
  })

  // worfy-polish ticket 616. The Russian forms are "if", "chosen in Q1" and "the answer to Q1".
  const IF_RU = '\u0435\u0441\u043b\u0438'
  const REFERENCES = [
    'if Q1 is (a)',
    'if Q1 = (a)',
    'if Q1 \u2014 (a)',
    'if Q1 - (a)',
    'if Q1(a)',
    'if Q1 (a)',
    'if Q1 is not (a)',
    'if **Q1** is **(a)**',
    'if Q12 is option (a)',
    `${IF_RU} Q1 \u2014 (\u0430)`,
    `${IF_RU} \u0432 Q1 \u0432\u044b\u0431\u0440\u0430\u043d\u043e (\u0430)`,
    `${IF_RU} \u043e\u0442\u0432\u0435\u0442 \u043d\u0430 Q1 \u2014 \u0432\u0430\u0440\u0438\u0430\u043d\u0442 (\u0430)`,
  ]

  it.each(REFERENCES)('a letter that names the answer to another question is no option: %s', (reference) => {
    const said = reference.replaceAll('**', '')
    const note = one(`Where?\n\n- (a) S3 \u2014 no new server\n- (b) Disk \u2014 needed ${reference}\n- (c) Tape`, '(b): cheap.')
    expect(note).toMatchObject({ listed: true, body: 'Where?', recommended: 1 })
    expect(note.options).toEqual([
      { letter: 'a', label: 'S3', note: 'no new server' },
      { letter: 'b', label: 'Disk', note: `needed ${said}` },
      { letter: 'c', label: 'Tape', note: '' },
    ])
    // In the name of an option, whose dash is no end of the name; before the options, and after them.
    expect(one(`Where?\n\n- (a) S3\n- (b) Disk, ${reference}`, '(a).').options).toEqual([{ letter: 'a', label: 'S3', note: '' }, { letter: 'b', label: `Disk, ${said}`, note: '' }])
    expect(one(`Where do they go, ${reference}?\n\n- (a) S3\n- (b) Disk`, 'Whatever is cheap.')).toMatchObject({ body: `Where do they go, ${reference}?`, options: [{ label: 'S3' }, { label: 'Disk' }] })
    expect(one(`Where?\n\n- (a) S3\n- (b) Disk\n\nIt changes little ${reference}.`, '(a).')).toMatchObject({ options: [{ label: 'S3' }, { label: 'Disk' }], after: `It changes little ${reference}.` })
  })

  it('a letter after the number of a question and other words is an option as before', () => {
    for (const [body, names] of [
      ['Q1 is unclear. (a) Card (b) Balance', ['Card', 'Balance']],
      ['Q1 is open: (a) Card (b) Balance', ['Card', 'Balance']],
      ['The same as in Q1, (a) Card or (b) Balance?', ['Card', 'Balance']],
      ['The same as Q1 but (a) Card or (b) Balance?', ['Card', 'Balance']],
      ['The answer of FAQ1 is (a) Card or (b) Balance?', ['Card', 'Balance']],
      ['Which: (a) Card, (b) as in Q1, (c) Balance?', ['Card', 'as in Q1', 'Balance']],
      ['Which: (a) Card, (b) as in Q1 or (c) Balance?', ['Card', 'as in Q1', 'Balance']],
    ] as const)
      expect([body, labels(one(body, '(a).'))]).toEqual([body, names])
  })

  it('no options where another letter stands inside a line beside the answer to another question', () => {
    const ways = 'Where do they go?\n\n(a) **S3** - survives a move of the server\n(b) **Disk** - free'
    for (const body of [
      `${ways}, only if Q1 is (a); with (c) there is no disk`,
      `${ways}, needs Q1 (a). With (c) there is no disk.`,
      `${ways}, only if Q1 is (a): (c) has no disk`,
      `${ways}, if Q1 is (a) or (c) and the shop agrees`,
      `${ways}\n\nDisk works only if Q1 is (a). If you take (c), S3 is the only way.`,
      // The first one in Russian: "only if Q1 - (a); with (c) there is no disk".
      '\u041a\u0443\u0434\u0430?\n\n(\u0430) **S3** \u2014 \u0434\u043e\u0440\u043e\u0436\u0435\n(\u0431) **\u0414\u0438\u0441\u043a** \u2014 \u0442\u043e\u043b\u044c\u043a\u043e \u0435\u0441\u043b\u0438 Q1 \u2014 (\u0430); \u043f\u0440\u0438 (\u0432) \u0434\u0438\u0441\u043a\u0430 \u043d\u0435\u0442',
      // No options at all, and options in one paragraph.
      'If Q1 is (b) we skip this. Under (a) who pays, and under (b) who signs?',
      'Which: (a) Card, if Q1 is (a), (b) Balance?',
      'Which: (a) Card, if Q1 is (a); (b) Balance?',
      'What if Q1 = (a)? Is it (a) Card or (b) Balance?',
      // The letters would run on through the answer to Q1.
      'Which: (a) Card or (b) Balance, if Q1 is (c) and the shop agrees?',
      'Which: (a) Card or (b) Balance, if Q1 = (c) and the shop agrees?',
      'If Q1 is (a) we need a disk, and with (b) a bucket?',
    ])
      for (const advice of ['(a): the server moves in March.', 'Whatever is cheap.']) expect([body, one(body, advice)]).toMatchObject([body, { options: [], recommended: null, body, after: '' }])
  })

  it('options in one paragraph stay options where nothing but a space or a dash stands between the number and the letter', () => {
    for (const [body, names] of [
      ['Which quarter? (a) Q1 (b) Q2', ['Q1', 'Q2']],
      ['If yes in Q1 \u2014 (a) keep or (b) drop?', ['keep', 'drop']],
      ['After Q2 - (a) Card or (b) Balance?', ['Card', 'Balance']],
      ['Release in Q3 (a) with sync or (b) without it?', ['with sync', 'without it']],
      ['Which: (a) Card (b) as in Q1 (c) Balance?', ['Card', 'as in Q1', 'Balance']],
    ] as const)
      expect([body, labels(one(body, '(a).'))]).toEqual([body, names])
    expect(labels(one('Which quarter?\n\n(a) Q1\n(b) Q2', '(a).'))).toEqual(['Q1', 'Q2'])
    // One letter alone begins its line, and the text itself may begin with one.
    expect(labels(one('Which quarter?\n\n(a) Q1 (b) Q2', '(a).'))).toEqual(['Q1', 'Q2'])
    expect(labels(one('(a) S3\n(b) Disk, if Q1 is (a)', '(a).'))).toEqual(['S3', 'Disk, if Q1 is (a)'])
  })

  it('the answer to another question makes no choice out of facts', () => {
    for (const reference of ['Q1 is (a)', 'Q1(a)']) expect(one(`Two risks:\n\n(a) the photos leak\n(b) the server dies\n\nDo we fix both if ${reference}?`, 'Both.').options).toEqual([])
    expect(one('Two risks: (a) the photos leak, (b) the server dies. Do we fix both if Q1 is (a)?', 'Both.').options).toEqual([])
  })

  it('advice that takes one option and adds another one later marks the first', () => {
    const ways = 'Which?\n\n(a) Phone\n(b) SMS\n(c) Push'
    const LATER = '\u043f\u043e\u0437\u0436\u0435'
    const THEN = '\u043f\u043e\u0442\u043e\u043c'
    const ADD = '\u0434\u043e\u0431\u0430\u0432\u0438\u043c'
    for (const advice of [
      '(a), and add (b) later.',
      '(a) and add (b) later',
      '(a), we can add (b) later.',
      '(a), and later add (b): it is cheap.',
      '(a): everybody has one, and add option (b) later.',
      '(a) Phone, and add (b) later when there are more of them.',
      'Go with **(a)**, and add **(b)** later.',
      `(a), \u0430 (b) ${ADD} ${LATER}.`,
      `(\u0430), \u0430 (\u0431) ${ADD} ${LATER}.`,
      `(\u0430), (\u0431) ${ADD} ${THEN}`,
      `(\u0430), \u0430 ${THEN} ${ADD} (\u0431).`,
      `(\u0430), \u0438 ${ADD} \u0432\u0430\u0440\u0438\u0430\u043d\u0442 (\u0431) ${LATER}, \u0435\u0441\u043b\u0438 \u043f\u043e\u043f\u0440\u043e\u0441\u044f\u0442.`,
    ])
      expect([advice, one(ways, advice).recommended]).toEqual([advice, 0])
    for (const advice of [
      '(a) and (b).',
      '(a), then (b).',
      '(a), and (b) later.',
      '(a), and add (b).',
      'Both.',
      '(a) and (c), and add (b) later.',
      '(a), and add (b) later, and (c) too.',
      '(a), and add (b) later is too expensive.',
      '(a) will not do, and add (b) later.',
      'Not (a), and add (b) later.',
      `(\u0430), ${THEN} (\u0431).`,
      `(\u0430) \u0438 (\u0431).`,
      `(\u0430), \u0430 (\u0431) ${LATER}.`,
    ])
      expect([advice, one(ways, advice).recommended]).toEqual([advice, null])
  })

  it('says no advice where the advice names no option', () => {
    expect(one('Where to: (a) the card or (b) the balance?', 'A refund is rare, decide later.').recommended).toBeNull()
    expect(one('Where to: (a) the card or (b) the balance?', 'Neither.').options).toHaveLength(2)
  })
})

describe('limits', () => {
  const many = (count: number): string => Array.from({ length: count }, (_, i) => question(i + 1)).join('\n\n')
  const lettersTo = (count: number): string => Array.from({ length: count }, (_, i) => `- (${'abcdefghij'[i]!}) way ${i + 1}`).join('\n')

  it(`takes ${MAX_QUESTIONS} questions, not one more`, () => {
    expect(round(many(MAX_QUESTIONS)).questions).toHaveLength(MAX_QUESTIONS)
    expect(kind(many(MAX_QUESTIONS + 1))).toBe('none')
  })

  it(`takes two to ${MAX_OPTIONS} options`, () => {
    expect(one(`Which?\n\n${lettersTo(MAX_OPTIONS)}`, '(a).').options).toHaveLength(MAX_OPTIONS)
    expect(one(`Which?\n\n${lettersTo(MAX_OPTIONS + 1)}`, '(a).').options).toEqual([])
    expect(one('Which?\n\n- (a) the only way', '(a).').options).toEqual([])
    const ways = (count: number): string => Array.from({ length: count }, (_, i) => `- road ${i + 1}`).join('\n')
    expect(one(`Which?\n\n${ways(MAX_OPTIONS)}`, 'Road 1.').options).toHaveLength(MAX_OPTIONS)
    expect(one(`Which?\n\n${ways(MAX_OPTIONS + 1)}`, 'Road 1.').options).toEqual([])
  })

  it(`takes a label of ${MAX_LABEL} characters, whole, and none longer`, () => {
    const label = 'x'.repeat(MAX_LABEL)
    expect(labels(one(`Which?\n\n- (a) ${label}\n- (b) y`, '(b).'))).toEqual([label, 'y'])
    expect(one(`Which?\n\n- (a) ${label}x\n- (b) y`, '(b).').options).toEqual([])
  })

  it('takes a message of 200,000 characters, not a longer one', () => {
    const rest = 200_000 - SKILL_ROUND.length - 1
    expect(kind(`${'x'.repeat(rest)}\n${SKILL_ROUND}`)).toBe('round')
    expect(kind(`${'x'.repeat(rest + 1)}\n${SKILL_ROUND}`)).toBe('none')
  })

  it('looks for no options in a body longer than 5,000 characters', () => {
    expect(one(`${'x'.repeat(4_900)}: (a) one or (b) two?`, '(a).').options).toHaveLength(2)
    expect(one(`${'x'.repeat(5_000)}: (a) one or (b) two?`, '(a).').options).toEqual([])
  })
})

describe('any text', () => {
  it('cut at every character reads or stays text, and never throws', () => {
    for (const { text } of [...good, ...near]) for (let end = 0; end <= text.length; end += 1) expect(() => parseRound(text.slice(0, end))).not.toThrow()
  })

  it('of 100,000 equal characters costs no more than any other', () => {
    const long = (part: string): string => part.repeat(Math.ceil(100_000 / part.length))
    const started = performance.now()
    for (const part of ['❓', ' ', '*', '-', '(', '(a) ', '`', '> ', '\n', 'x', '**Q1** ', '❓ **Q1** ', ', or ', '"', 'Q1 \u2014 (a) ', 'Q1 is ', ', and add (b) later']) {
      parseRound(`${question(1)}\n\n${long(part)}`)
      parseRound(`❓ **Q1** - **Storage**: ${long(part).slice(0, 4_990)}\n\n➡️ ${long(part).slice(0, 4_990)}`)
      parseRound(`❓ **Q1** ${long(part)}`)
      parseRound(`❓ **${long(part)}`)
    }
    // 68 texts, 100 KB each. One quadratic pattern alone takes minutes.
    expect(performance.now() - started).toBeLessThan(20_000)
  })
})

describe('a round in words', () => {
  it('counts the questions and names every one', () => {
    expect(roundWords(SKILL_ROUND)).toBe('2 questions: Storage, Retries')
    expect(roundWords(question(6))).toBe('1 question: Title 6')
    expect(roundWords('Done, all tests pass.')).toBeNull()
  })
})
