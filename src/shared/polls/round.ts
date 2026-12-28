// Reads a round of questions out of a message of the agent (worfy-live-blocks ticket 02, ADR-0131): the format is the one
// the skill `grilling` gives the model (harness/skills/grilling/SKILL.md),
//
//   ❓ **Q1** - **title**: body, one or more paragraphs
//
//   ➡️ advice
//
// with `---` between the questions. worfy only reads it: nothing is added to the skill or to the prompt, so a terminal shows
// the same text. Pure functions over one text.
//
// The rule of the whole file: in doubt the text is no round, and a question has no options. The person then sees the
// message as it is. A round is all or nothing (a question left out of the cards would go unseen), and every word of the
// message is in one part of the reading: before the round, in a question, or after the round. A wrong button is worse than
// none: options count only where the text itself shows where each begins and ends.
//
// Every pattern here has bounded repeats or runs over a part cut to MAX_BODY: the text is the model's.

/** Limits of a round; past them the message stays text, or the question has no options. */
export const MAX_QUESTIONS = 30
export const MAX_OPTIONS = 8
export const MAX_LABEL = 200
const MAX_TEXT = 200_000
/** A body or an advice longer than this is not searched for options. */
const MAX_BODY = 5_000

export interface PollOption {
  /** The letter as the agent wrote it: `b` of «(b)»; null for options without letters. */
  letter: string | null
  /** The name of the option, plain text, whole. */
  label: string
  /** What the agent says of it, plain text; '' without. */
  note: string
}

export interface PollQuestion {
  /** The agent's number: a later round may begin with Q6. */
  n: number
  title: string
  /** Text of the agent between the question before and this one: the heading of a group. '' without. */
  lead: string
  /** The question itself, Markdown: up to the options where they were lines of their own, else whole. */
  body: string
  /** What follows such options in the text, Markdown; '' without. */
  after: string
  options: PollOption[]
  /** The options were lines of their own in the text and stand in `options` alone; false: `body` holds them too. */
  listed: boolean
  /** The option the advice names, by its place in `options`; null when it names none. */
  recommended: number | null
  /** What the agent advises, Markdown; '' without. */
  advice: string
}

export interface Round {
  kind: 'round'
  questions: PollQuestion[]
  /** The message before the round, the round as it was written, and the message after it. */
  intro: string
  source: string
  tail: string
  /** Where `tail` begins in the message: a code block of it keeps the place it is known by. */
  tailAt: number
}

/** A message as read: a round, or why it is none. */
export type RoundReading = Round | { kind: 'none'; reason: string }

const none = (reason: string): RoundReading => ({ kind: 'none', reason })

const ADVICE = /^ {0,3}➡\uFE0F?/u
const RULE = /^ {0,3}(?:(?:- {0,4}){3,}|(?:\* {0,4}){3,})$/
const HEADING = /^ {0,3}#{1,6}(?: |$)/
const ITEM = /^( {0,3})(?:[-*+]|\d{1,2}[.)]) +(.*)$/
const INDENTED = /^(?: {2,}|\t)/
const PLACEHOLDER = /^<[^<>]+>$/
/** A line that begins like a question of a round, however it goes on. */
const MARKED = /^\s*(?:[-*+] {1,3}|\d{1,2}[.)] {1,3})?❓\uFE0F? {0,4}[*_]{0,3} {0,4}Q ?\d/u
const HEAD_START = /^ {0,3}❓\uFE0F? {0,4}\*\* {0,4}Q(\d{1,2}) {0,4}/u

/** Markdown's marks for bold and code taken out: labels and titles are drawn as plain text. */
const withoutMarks = (text: string): string => text.replace(/\*\*|`/g, '')
/** One line for comparisons: no marks, no quotes, single spaces, lower case. */
const plain = (text: string): string =>
  text
    .replace(/\uFE0F/g, '')
    .replace(/[*_`"«»“”]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

/** What a line is part of: the agent's own text at the top level, a code fence, a quote, or indented code. */
type Part = 'own' | 'fenced' | 'quoted' | 'indented'

function partsOf(lines: readonly string[]): Part[] {
  let fence = null as string | null
  let quoted = false
  return lines.map((line) => {
    const [, mark = '', rest = ''] = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line) ?? []
    if (fence !== null) {
      if (mark[0] === fence[0] && mark.length >= fence.length && rest.trim() === '') fence = null
      return 'fenced'
    }
    if (mark !== '') {
      fence = mark
      quoted = false
      return 'fenced'
    }
    // A quote runs on over the plain lines after it, up to a blank one.
    quoted = line.trim() !== '' && (/^ {0,3}>/.test(line) || (quoted && !RULE.test(line) && !HEADING.test(line)))
    if (quoted) return 'quoted'
    return /^(?: {4}|\t)/.test(line) ? 'indented' : 'own'
  })
}

interface Head {
  at: number
  n: number
  title: string
  rest: string
}

/** The question `line` opens; null when it opens none. The skill's `**Q1** - **title**:`, or one bold run `**Q1 - title**`. */
function headOf(line: string, at: number): Head | null {
  const start = HEAD_START.exec(line)
  if (start === null) return null
  const after = line.slice(start[0].length)
  const joint = /^(?:\*\* {0,4}[-–—:.]? {0,4}\*\*|[-–—:.] {0,4})/.exec(after)
  if (joint === null) return null
  const text = after.slice(joint[0].length)
  const end = text.indexOf('**')
  if (end < 1) return null
  const title = withoutMarks(text.slice(0, end)).replace(/[: ]{1,8}$/, '').trim()
  const rest = text.slice(end + 2).trim().replace(/^[-–—:.](?= |$)/, '').trim()
  return title === '' ? null : { at, n: Number(start[1]), title, rest }
}

/** A line that shows nothing of its own at the edge of a part: blank, or a rule. */
const dead = (line: string | undefined): boolean => line !== undefined && (line.trim() === '' || RULE.test(line))

/** `lines` without the blank lines and the rules around them, as one text. */
function trimmed(lines: readonly string[]): string {
  let from = 0
  let to = lines.length
  while (from < to && dead(lines[from])) from += 1
  while (to > from && dead(lines[to - 1])) to -= 1
  return lines.slice(from, to).join('\n').trimEnd()
}

/** Reads one message of the agent. What stands in it word for word elsewhere is not known here: see standsIn. */
export function parseRound(text: string): RoundReading {
  // The one mark every round has: nearly every message ends here.
  if (!text.includes('❓')) return none('no question line')
  if (text.length > MAX_TEXT) return none('too long')
  const raw = text.split('\n')
  const lines = raw.map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line))
  const offsets: number[] = []
  let offset = 0
  for (const line of raw) {
    offsets.push(offset)
    offset += line.length + 1
  }
  const parts = partsOf(lines)
  const heads: Head[] = []
  for (const [at, line] of lines.entries()) {
    const head = parts[at] === 'own' ? headOf(line, at) : null
    if (head !== null) heads.push(head)
    else if (parts[at] !== 'fenced' && MARKED.test(line)) return none('a question line that does not read')
  }
  const [first] = heads
  if (first === undefined) return none('no question line')
  if (heads.length > MAX_QUESTIONS) return none('too many questions')
  if (heads.some((head, i) => head.n !== first.n + i)) return none('the numbers do not follow each other')

  const questions: PollQuestion[] = []
  let end = lines.length
  let lead = ''
  for (const [i, head] of heads.entries()) {
    const last = i === heads.length - 1
    const stop = last ? lines.length : heads[i + 1]!.at
    const adviceAt = lines.findIndex((line, at) => at > head.at && at < stop && parts[at] === 'own' && ADVICE.test(line))
    const own = adviceAt < 0 ? head.at : adviceAt
    const firstLine = adviceAt < 0 ? head.rest : lines[own]!.replace(ADVICE, '').trim()
    // Where the question's own text ends: a rule or a heading begins what stands between the questions. After the last
    // advice a new plain paragraph is a closing remark.
    let at = own + 1
    for (; at < stop; at += 1) {
      if (parts[at] !== 'own') continue
      const line = lines[at]!
      if (RULE.test(line) || HEADING.test(line)) break
      if (last && adviceAt >= 0 && line.trim() !== '' && lines[at - 1]!.trim() === '' && !ITEM.test(line) && !INDENTED.test(line) && trimmed([firstLine, ...lines.slice(own + 1, at)]) !== '') break
    }
    const text = trimmed([firstLine, ...lines.slice(own + 1, at)])
    const body = adviceAt < 0 ? text : trimmed([head.rest, ...lines.slice(head.at + 1, adviceAt)])
    const advice = adviceAt < 0 ? '' : text
    if ([head.title, body, advice].some((part) => PLACEHOLDER.test(part))) return none('a template, not a question')
    questions.push({ n: head.n, title: head.title, lead, advice, ...(optionsOf(head.title, body, advice) ?? { body, after: '', options: [], listed: false, recommended: null }) })
    lead = last ? '' : trimmed(lines.slice(at, stop))
    if (last) end = at
  }
  if (questions.every((question) => question.advice === '')) return none('no advice at all')
  // The rules around the round go: its frame stands in their place.
  let from = first.at
  while (dead(lines[from - 1])) from -= 1
  const source = text.slice(offsets[first.at], offsets[end] ?? text.length).trimEnd()
  while (dead(lines[end])) end += 1
  const tailAt = offsets[end] ?? text.length
  return { kind: 'round', questions, intro: text.slice(0, offsets[from]), source, tail: text.slice(tailAt), tailAt }
}

/** Whether a question of `round` stands word for word in `text`: what the Session read or was told, so the round is a copy. */
export function standsIn(round: Round, text: string): boolean {
  // Most texts name no question of a round at all; only the others are worth the comparison.
  if (!/q\d/i.test(text)) return false
  const joint = (line: string): string => line.replace(/\b(q\d{1,2}) ?[-–—:.]? ?/g, '$1 ')
  const seen = joint(plain(text))
  return round.questions.some((question) => seen.includes(joint(plain(`Q${question.n} - ${question.title}`))))
}

// ── options ────────────────────────────────────────────────────────────────────────────────────────────────

type Options = Pick<PollQuestion, 'body' | 'after' | 'options' | 'listed' | 'recommended'>

// Russian rounds have Cyrillic letters and words. The code holds them as escapes: \u0430-\u0437 are the first eight letters,
// \u0438\u043b\u0438 and \u043b\u0438\u0431\u043e are "or", \u0438 is "and", \u0432\u0430\u0440\u0438\u0430\u043d\u0442 is "option".
const LATIN = 'abcdefgh'
const CYRILLIC = '\u0430\u0431\u0432\u0433\u0434\u0435\u0436\u0437'
const letterIndex = (letter: string): number => {
  const one = letter.toLowerCase()
  return LATIN.includes(one) ? LATIN.indexOf(one) : CYRILLIC.indexOf(one)
}

/** «**Card** - money returns in 3 days» as a label and a note. */
function optionOf(raw: string, letter: string | null = null): PollOption {
  const text = raw.replace(/\s+/g, ' ').trim().replace(/[;,.]$/, '').trim()
  const bold = /^\*\*([^*]+)\*\* ?[-–—:.,]? ?(.*)$/.exec(text)
  if (bold !== null) return { letter, label: withoutMarks(bold[1]!).replace(/[:.]$/, '').trim(), note: withoutMarks(bold[2]!).trim() }
  const cut = /^(.{1,80}?)(?: [-–—] |: )(.+)$/.exec(text)
  return cut === null ? { letter, label: withoutMarks(text), note: '' } : { letter, label: withoutMarks(cut[1]!).trim(), note: withoutMarks(cut[2]!).trim() }
}

const usable = (options: readonly PollOption[]): boolean =>
  options.length >= 2 && options.length <= MAX_OPTIONS && options.every(({ label }) => label !== '' && label.length <= MAX_LABEL) && new Set(options.map(({ label }) => plain(label))).size === options.length

/** Nothing, or a mark that ends the name of an option: «Telegram, most clients are there», not «Telegram does not fit». */
const ENDS = /^(?:$| ?[-–—:;,.!(])/

/** The option whose label the advice begins with; of «Card» and «Card and balance» the longer one is meant. */
function namedFirst(advice: string, options: readonly PollOption[]): number | null {
  const said = plain(advice)
  const hits = options.flatMap(({ label }, i) => (said.startsWith(plain(label)) && ENDS.test(said.slice(plain(label).length)) ? [i] : []))
  return hits.sort((a, b) => options[b]!.label.length - options[a]!.label.length)[0] ?? null
}

/** The option whose letter the advice begins with: «(b): …», «Option b, …», «(b) to the balance …» with its label's own first word. */
function letterFirst(advice: string, options: readonly PollOption[]): number | null {
  const said = /^(?:(?:option|variant|\u0432\u0430\u0440\u0438\u0430\u043d\u0442) )?(?:\(([a-h\u0430-\u0437])\)|([a-h\u0430-\u0437])\)|([a-h\u0430-\u0437])(?= ?[-–—:,]|\. |\.?$)) ?/u.exec(plain(advice))
  if (said === null) return null
  const i = letterIndex((said[1] ?? said[2] ?? said[3])!)
  const label = options[i]?.label
  if (label === undefined) return null
  const rest = plain(advice).slice(said[0].length)
  const word = (text: string): string => text.split(/[ ,.:;]/, 1)[0]!
  return ENDS.test(rest) || word(rest) === word(plain(label)) ? i : null
}

/** The options a question shows, by the first of three ways that reads; null: none are sure. */
export function optionsOf(title: string, body: string, advice: string): Options | null {
  if (body.length > MAX_BODY || advice.length > MAX_BODY) return null
  return lettered(body, advice) ?? listed(body, advice) ?? either(title, body, advice)
}

/** Every form of a letter at the start of a line as «(a) »: `a)`, `- (a)`, `- **a)** `, `**(a) Card**`; null without one. */
function letterLine(line: string): string | null {
  const bold = /^[ \t]{0,3}(?:[-*+][ \t]{1,3})?\*\*\(?([a-z\u0430-\u044f])[).][ \t]{0,3}(\*\*)?[ \t]{0,3}/iu.exec(line)
  if (bold !== null) return `(${bold[1]}) ${bold[2] === undefined ? '**' : ''}${line.slice(bold[0].length)}`
  const mark = /^[ \t]{0,3}(?:[-*+][ \t]{1,3})?\(?([a-z\u0430-\u044f])\)[ \t]{0,3}/iu.exec(line)
  return mark === null ? null : `(${mark[1]}) ${line.slice(mark[0].length)}`
}

/** An option without what joins it to the next one: «card, or» is «card». */
function withoutJoiner(piece: string): string {
  const cut = (text: string): string => {
    let end = text.length
    while (end > 0 && /[\s,;]/.test(text[end - 1]!)) end -= 1
    return text.slice(0, end)
  }
  return cut(cut(piece).replace(/[\s,;](?:or|and|\u0438\u043b\u0438|\u0438|\u043b\u0438\u0431\u043e)$/i, '')).trim()
}

/** «(a) … (b) …», in one paragraph or one a line. The letters run from the first one without a gap. */
function lettered(body: string, advice: string): Options | null {
  const text = body
    .split('\n')
    .map((line) => letterLine(line) ?? line)
    .join('\n')
  const marks = [...text.matchAll(/(?:^|(?<=[\s*]))\(([a-z\u0430-\u044f])\)[ \t]*/gimu)]
  if (marks.length < 2 || marks.some((mark, i) => letterIndex(mark[1]!) !== i)) return null
  const options = marks.map((mark, i) => {
    const piece = text.slice(mark.index + mark[0].length, marks[i + 1]?.index).split(/\n[ \t]*\n/, 1)[0]!
    if (i < marks.length - 1) return optionOf(withoutJoiner(piece), mark[1])
    // The last one ends with its line; with its first sentence too, unless it is a name and what is said of it.
    const line = piece.split(/\n(?! {2,})/, 1)[0]!
    const whole = optionOf(withoutJoiner(line), mark[1])
    const alone = mark.index === 0 || text[mark.index - 1] === '\n'
    if (alone && whole.note !== '' && !/[.?!] /.test(whole.label)) return whole
    return optionOf(withoutJoiner(line.split(/(?<=[^.\s][.?!])\s+(?=\p{Lu})/u, 1)[0]!.replace(/\?$/, '')), mark[1])
  })
  if (!usable(options)) return null
  const recommended = letterFirst(advice, options) ?? namedFirst(advice, options)
  const place = inPlace(body, options, (line) => letterLine(line)?.slice('(a) '.length) ?? null)
  return { options, recommended, ...(place ?? { body, after: '', listed: false }) }
}

/**
 * A list without letters may hold facts. It counts only when it is the only list, stands after a line that ends with «:» or
 * «?», and the advice begins with one of its items.
 */
function listed(body: string, advice: string): Options | null {
  const lines = body.split('\n')
  const at = lines.flatMap((line, i) => (ITEM.test(line) ? [i] : []))
  const [first] = at
  if (first === undefined || at.length < 2) return null
  let end = at.at(-1)! + 1
  while (end < lines.length && INDENTED.test(lines[end]!)) end += 1
  if (lines.slice(first, end).some((line) => line.trim() !== '' && !ITEM.test(line) && !INDENTED.test(line))) return null
  const before = lines.slice(0, first).findLast((line) => line.trim() !== '') ?? ''
  if (!/[:?]\*{0,2}\s*$/.test(before)) return null
  const options = at.map((from, i) => optionOf([ITEM.exec(lines[from]!)![2], ...lines.slice(from + 1, at[i + 1] ?? end)].join(' ')))
  const recommended = usable(options) ? namedFirst(advice, options) : null
  if (recommended === null) return null
  const place = inPlace(body, options, (line) => ITEM.exec(line)?.[2] ?? null)
  return { options, recommended, ...(place ?? { body, after: '', listed: false }) }
}

/**
 * The body cut around options that are lines of their own, so buttons take the place of those lines; null when a word would
 * be lost by it: an option with a list, code or a link in it, or with more text than its button shows.
 */
function inPlace(body: string, options: readonly PollOption[], item: (line: string) => string | null): Pick<Options, 'body' | 'after' | 'listed'> | null {
  const lines = body.split('\n')
  const first = lines.findIndex((line) => item(line) !== null)
  if (first < 0) return null
  const groups: string[][] = []
  let end = first
  for (let at = first; at < lines.length; at += 1) {
    const line = lines[at]!
    const text = item(line)
    if (text !== null) groups.push([text])
    else if (INDENTED.test(line)) {
      if (ITEM.test(line.trim())) return null
      groups.at(-1)!.push(line)
    } else if (line.trim() !== '') break
    if (line.trim() !== '') end = at + 1
  }
  const same = groups.length === options.length && groups.every((group, i) => {
    const text = group.join(' ')
    const read = optionOf(withoutJoiner(text).replace(/\?$/, ''))
    return !/\]\(|:\/\/|```|~~~/.test(text) && read.label === options[i]!.label && read.note === options[i]!.note
  })
  return same ? { body: trimmed(lines.slice(0, first)), after: trimmed(lines.slice(end)), listed: true } : null
}

/**
 * «X or Y» only where both ends of both parts are visible: the whole title, the words after a colon, or parts marked by
 * bold, code or quotes; and the advice begins with one of them.
 */
function either(title: string, body: string, advice: string): Options | null {
  const flat = body.replace(/\n+/g, ' ')
  const question = flat.slice(0, flat.lastIndexOf('?') + 1)
  const asked = question.slice(Math.max(...['.', '!', '?'].map((mark) => question.lastIndexOf(mark, question.length - 2))) + 1)
  const marked = [...asked.matchAll(/\*\*([^*]+)\*\*|`([^`]+)`|«([^»]+)»|"([^"]+)"|“([^”]+)”/g)]
  const candidates = [title.replace(/\?$/, '')]
  if (asked.includes(': ')) candidates.push(asked.slice(asked.lastIndexOf(': ') + 2).replace(/\?$/, ''))
  const [one, two] = marked
  if (one !== undefined && two !== undefined && marked.length === 2 && /^,? (?:or|\u0438\u043b\u0438|\u043b\u0438\u0431\u043e) $/i.test(asked.slice(one.index + one[0].length, two.index)))
    candidates.unshift([one, two].map((mark) => mark.slice(1).find((part) => part !== undefined)!).join(' or '))
  for (const candidate of candidates) {
    if (!/\s(?:or|\u0438\u043b\u0438|\u043b\u0438\u0431\u043e)\s/i.test(candidate)) continue
    const options = candidate.split(/,?\s+(?:or|\u0438\u043b\u0438|\u043b\u0438\u0431\u043e)\s+|,\s+/i).map((part): PollOption => ({ letter: null, label: part.trim().replace(/[*`"«»“”]/g, ''), note: '' }))
    if (!usable(options) || options.some(({ label }) => label.split(/\s+/).length > 4)) continue
    const recommended = namedFirst(advice, options)
    if (recommended !== null) return { body, after: '', options, listed: false, recommended }
  }
  return null
}
