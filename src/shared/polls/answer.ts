// The answer to a round of questions (worfy-live-blocks ticket 02): one ordinary message of the person, which the agent
// reads as words and worfy reads back, so whether a poll is answered is in the history of the Session and nowhere else.
//
//   Answers to your questions (4 of 5):
//
//   Q1. Storage: yes, as you advise
//   Q2. Retries: «not now, after the release»
//   Q3. Refund target: (c) the buyer chooses
//   Q4. Old orders: no answer
//   Q5. Logo: no, not as you advise
//
// The numbers and the titles are the agent's. «No» is to the advice, and says so: of «Who answers at night?» a bare «no» would
// tell nothing. An option without a letter is `option «Telegram»`: a name alone could read as one of the other answers. The
// lines of the person's own words after the first are indented, so none begins a question.

export type GivenAnswer = { kind: 'yes' } | { kind: 'no' } | { kind: 'option'; letter: string | null; label: string } | { kind: 'own'; text: string }

export interface PollAnswer {
  n: number
  title: string
  /** null: the question was left out. */
  given: GivenAnswer | null
}

const HEADER = /^Answers to your questions \((\d{1,2}) of (\d{1,2})\):$/
const YES = 'yes, as you advise'
const NO = 'no, not as you advise'
const NONE = 'no answer'
const INDENT = '   '

/** The person's own words as the message holds them: no space around them or at the end of a line. */
export const ownWords = (text: string): string =>
  text
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .join('\n')
    .trim()

function words(given: GivenAnswer | null): string {
  if (given === null) return NONE
  if (given.kind === 'yes') return YES
  if (given.kind === 'no') return NO
  if (given.kind === 'option') return given.letter === null ? `option «${given.label}»` : `(${given.letter}) ${given.label}`
  return `«${ownWords(given.text).split('\n').map((line, at) => (at === 0 || line === '' ? line : `${INDENT}${line}`)).join('\n')}»`
}

/** The message that answers a round. */
export function answerText(answers: readonly PollAnswer[]): string {
  const given = answers.filter((answer) => answer.given !== null).length
  return [`Answers to your questions (${given} of ${answers.length}):`, '', ...answers.map((answer) => `Q${answer.n}. ${answer.title}: ${words(answer.given)}`)].join('\n')
}

/** Whether `message` begins as answerText writes it: it repeats titles of the agent's questions and is no text from elsewhere. */
export const isAnswer = (message: string): boolean => HEADER.test(message.split('\n', 1)[0]!)

function read(text: string): GivenAnswer | null | undefined {
  if (text === NONE) return null
  if (text === YES) return { kind: 'yes' }
  if (text === NO) return { kind: 'no' }
  if (text.startsWith('«') && text.endsWith('»') && text.length > 2) return { kind: 'own', text: text.slice(1, -1) }
  const named = /^option «([^\n]+)»$/.exec(text)
  if (named !== null) return { kind: 'option', letter: null, label: named[1]! }
  const lettered = /^\(([a-z\u0430-\u044f])\) ([^\n]+)$/iu.exec(text)
  return lettered === null ? undefined : { kind: 'option', letter: lettered[1]!, label: lettered[2]! }
}

/**
 * Reads a message answerText wrote for these questions back into its answers; null for any other text. The whole message has
 * to read: the header, and every question in its order with its own number and title.
 */
export function parseAnswer(message: string, questions: readonly { n: number; title: string }[]): PollAnswer[] | null {
  const [head = '', blank, ...lines] = message.trimEnd().split('\n')
  const count = HEADER.exec(head)
  if (count === null || blank !== '' || Number(count[2]) !== questions.length) return null
  const answers: PollAnswer[] = []
  let at = 0
  for (const { n, title } of questions) {
    const start = `Q${n}. ${title}: `
    if (lines[at]?.startsWith(start) !== true) return null
    const own = [lines[at]!.slice(start.length)]
    at += 1
    for (; at < lines.length && (lines[at] === '' || lines[at]!.startsWith(INDENT)); at += 1) own.push(lines[at]!.slice(INDENT.length))
    const given = read(own.join('\n'))
    if (given === undefined) return null
    answers.push({ n, title, given })
  }
  return at === lines.length && answers.filter((answer) => answer.given !== null).length === Number(count[1]) ? answers : null
}
