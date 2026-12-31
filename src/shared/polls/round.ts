// Reads a round of questions out of a message of the agent (worfy-live-blocks ticket 02, ADR-0131): the format is the one
// the skill `grilling` gives the model (harness/skills/grilling/SKILL.md),
//
//   ❓ **Q1** - **title**: body, one or more paragraphs
//
//   ➡️ advice
//
// with `---` between the questions and the options of a question on lines of their own, `(a) name - what sets it apart`. worfy
// only reads it: nothing in it is there for worfy alone, so a terminal shows the same text. Pure functions over one text.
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
/** A point of a list: its indent, its mark, its text. */
const ITEM = /^( {0,3})([-*+]|\d{1,2}[.)]) +(.*)$/
const INDENTED = /^(?: {2,}|\t)/
const PLACEHOLDER = /^<[^<>]+>$/
/** A line that begins like a question of a round, however it goes on. */
const MARKED = /^\s*(?:#{1,6} {1,3})?(?:[-*+] {1,3}|\d{1,2}[.)] {1,3})?[*_]{0,3}❓\uFE0F? {0,4}[*_]{0,3} {0,4}Q ?\d/u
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
    // Three backticks with another one after them are code inside a line, no fence.
    if (mark !== '' && !(mark.startsWith('`') && rest.includes('`'))) {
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

/**
 * `text` as it is looked through for a copy of a round; null when it names no question of any round, as most texts do.
 * A tool may answer in JSON, where a quotation mark is `\"` and a line break `\n`.
 */
export function lookedThrough(text: string): string | null {
  return /q\d/i.test(text) ? plain(text.replace(/\\[nrt]/g, ' ').replaceAll('\\', '')).replace(/\b(q\d{1,2}) ?[-–—:.]? ?/g, '$1 ') : null
}

const WORD = /[\p{L}\p{N}]/u

/** Whether a question of `round` stands word for word in `seen` (lookedThrough): what the Session read or was told, so the round is a copy. */
export function standsIn({ questions }: Pick<Round, 'questions'>, seen: string): boolean {
  return questions.some(({ n, title }) => {
    const asked = lookedThrough(`Q${n} - ${title}`)!.trimEnd()
    for (let at = seen.indexOf(asked); at >= 0; at = seen.indexOf(asked, at + 1)) {
      // «Q1 Log» is not «Q1 Logs», nor «FAQ1 Log».
      if (!WORD.test(seen[at - 1] ?? '') && !WORD.test(seen[at + asked.length] ?? '')) return true
    }
    return false
  })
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

/** The signs of other scripts as the ones the patterns below know, one for one, so every place in the text stays. */
const SIGNS: Readonly<Record<string, string>> = { '\uFF1F': '?', '\u061F': '?', '\u3002': '.', '\uFF01': '!', '\u3001': ',', '\uFF0C': ',', '\u060C': ',', '\uFF1A': ':', '\uFF1B': ';' }
const signs = (text: string): string => text.replace(/[\uFF1F\u061F\u3002\uFF01\u3001\uFF0C\u060C\uFF1A\uFF1B]/g, (sign) => SIGNS[sign]!)
/** The question mark an option ends with, which may stand apart. */
const ASKS = /\s*[?\uFF1F\u061F]$/

/**
 * The answer to another question, named inside this one: «needed if Q1 is (a)», «Q1 = (a)», «Q1 (a)». Between the number and
 * the letter stand at most two signs or words of a closed list, no comma and no end of a sentence: in «Q1 is unclear. (a) Card»
 * the letter is an option. The Russian words are "this", "not", "answer", "option", "chosen", "they chose", "decided", "they took",
 * "will be" and "equals". Group 1 is what stands between, group 2 the letter.
 */
const REFERENCE =
  /(?<![\p{L}\p{N}])Q ?\d{1,2}(\*{0,2}(?:[^\S\n]{0,2}(?:(?:is|was|not|option|variant|answered|chosen|picked|equals|\u044d\u0442\u043e|\u043d\u0435|\u043e\u0442\u0432\u0435\u0442|\u0432\u0430\u0440\u0438\u0430\u043d\u0442|\u0432\u044b\u0431\u0440\u0430\u043d[\u043e\u0430\u044b]?|\u0432\u044b\u0431\u0440\u0430\u043b\u0438|\u0440\u0435\u0448\u0435\u043d\u043e|\u0432\u0437\u044f\u043b\u0438|\u0431\u0443\u0434\u0435\u0442|\u0440\u0430\u0432\u043d\u043e)(?!\p{L})|[=\-\u2013\u2014])){0,2}[^\S\n]{0,2}\*{0,2})\(([a-z\u0430-\u044f])\)/giu
/** Stands in the place of a reference, sign for sign, while the letters of the options are looked for. */
const COVER = '\uFFFC'

/** «**Card** - money returns in 3 days» as a label and a note. The dash of «Disk, if Q1 - (a)» ends no name. */
function optionOf(raw: string, letter: string | null = null): PollOption {
  const text = raw.replace(/\s+/g, ' ').trim().replace(/[;,.\u3002\uFF0C\u3001\u060C\uFF1B]$/, '').trim()
  const bold = /^\*\*([^*]+)\*\* ?[-–—:.,]? ?(.*)$/.exec(text)
  if (bold !== null) return { letter, label: withoutMarks(bold[1]!).replace(/[:.]$/, '').trim(), note: withoutMarks(bold[2]!).trim() }
  const cut = /^(.{1,80}?)(?!(?<=Q ?\d{1,2}\*{0,2}) [-–—] (?:[^\s(]{1,12} )?\*{0,2}\([a-z\u0430-\u044f]\))(?: [-–—] |: )(.+)$/i.exec(text)
  return cut === null ? { letter, label: withoutMarks(text), note: '' } : { letter, label: withoutMarks(cut[1]!).trim(), note: withoutMarks(cut[2]!).trim() }
}

/** Two options with one name, a cell of a table, a name too long for a button: no options at all. */
const usable = (options: readonly PollOption[]): boolean =>
  options.length <= MAX_OPTIONS && options.every(({ label, note }) => label !== '' && label.length <= MAX_LABEL && !`${label}${note}`.includes('|')) && new Set(options.map(({ label }) => plain(label))).size === options.length

/** Nothing, or a mark that ends the name of an option: «Telegram, most clients are there», not «Telegram does not fit». */
const ENDS = /^(?:$| ?[-–—:;,.!(])/

/** What joins the name of one option to the next one: «Card, balance», «(a), then (b)». */
const JOINER = /^[ ,;]{1,2}(?:(?:and|or|then|plus|with|&|\+|\u0438|\u0438\u043b\u0438|\u043b\u0438\u0431\u043e|\u0437\u0430\u0442\u0435\u043c|\u043f\u043b\u044e\u0441) )?/

/**
 * What follows the letter of the option that is chosen for a reason, for now or over another: «(b) because …», «(b) for now.»,
 * «(b) instead of (a)». In Russian also "since" and "but not". The last two choose only where they end: «(a) for now is too
 * expensive» and «(a) instead of (b) makes no sense» advise something else.
 */
const CHOSEN =
  /^(?:(?:because|\u043f\u043e\u0442\u043e\u043c\u0443 \u0447\u0442\u043e|\u0442\u0430\u043a \u043a\u0430\u043a) |(?:for now|\u043f\u043e\u043a\u0430)(?=[,;:.!]|$)|(?:instead of|rather than|and not|\u0432\u043c\u0435\u0441\u0442\u043e|\u0430 \u043d\u0435) \([a-h\u0430-\u0437]\)(?=[,;:.!]|$| (?:because|\u043f\u043e\u0442\u043e\u043c\u0443 \u0447\u0442\u043e|\u0442\u0430\u043a \u043a\u0430\u043a) ))/

/**
 * The words that choose the option right after them, at the start of the advice: «Go with (b)», «I would take (b)», «Not (a),
 * but (b)». A closed list: after any other words a letter is no advice, whatever they say of it. The Russian ones are "we
 * take", "I take", "take", "we choose", "I choose", "I would take", "I would choose", "I am for", "better", "I advise" and
 * "not (a), but".
 */
const CHOOSES = new RegExp(
  `^(?:${[
    "(?:(?:i|we)(?: would| will| should|['\\u2019]d|['\\u2019]ll) |let us |let['\\u2019]s )?(?:go (?:with|for)|take|choose|pick)",
    'i (?:go (?:with|for)|take|choose|pick|recommend|suggest|advise|prefer)',
    'my (?:pick|choice|advice)(?: is|:)',
    'better:?',
    'not \\([a-h]\\),? but',
    '(?:\\u0434\\u0430\\u0432\\u0430\\u0439\\u0442\\u0435 )?(?:\\u0431\\u0435\\u0440[\\u0435\\u0451]\\u043c|\\u0432\\u043e\\u0437\\u044c\\u043c[\\u0435\\u0451]\\u043c|\\u0432\\u044b\\u0431\\u0438\\u0440\\u0430\\u0435\\u043c|\\u0432\\u044b\\u0431\\u0435\\u0440\\u0435\\u043c)',
    '(?:\\u044f )?(?:\\u0431\\u0435\\u0440\\u0443|\\u0432\\u044b\\u0431\\u0438\\u0440\\u0430\\u044e|\\u0441\\u043e\\u0432\\u0435\\u0442\\u0443\\u044e|\\u0440\\u0435\\u043a\\u043e\\u043c\\u0435\\u043d\\u0434\\u0443\\u044e|\\u043f\\u0440\\u0435\\u0434\\u043b\\u0430\\u0433\\u0430\\u044e)',
    '(?:\\u0431\\u0435\\u0440\\u0438|\\u0432\\u043e\\u0437\\u044c\\u043c\\u0438)(?:\\u0442\\u0435)?',
    '\\u044f (?:\\u0431\\u044b (?:\\u0432\\u0437\\u044f\\u043b|\\u0432\\u044b\\u0431\\u0440\\u0430\\u043b)\\u0430?|\\u0437\\u0430)',
    '\\u043b\\u0443\\u0447\\u0448\\u0435:?',
    '\\u043d\\u0435 \\([\\u0430-\\u0437]\\),? \\u0430',
  ].join('|')}) (?=\\(|option |variant |\\u0432\\u0430\\u0440\\u0438\\u0430\\u043d\\u0442 )`,
  'u',
)

/** An advice that answers yes or no, in English or Russian. Not «No difference …». */
const YES_OR_NO = /^(?:yes|no|\u0434\u0430|\u043d\u0435\u0442)(?= ?(?:[-\u2013\u2014,.:;!(]|$))/

/**
 * What stands before a letter that the option chosen before it is set against: «(b), not (a)», «(b): faster than (a)». The
 * Russian words are "not", "without", "except", "than", "instead of", "against" and "unlike". A word missing here takes the
 * mark away, it never sets a wrong one.
 */
const AGAINST =
  /(?:^|[ ,:;(])(?:not(?! only)|never|without|than|unlike|instead of|against|drop|skip|avoid|except|[a-z]+n['\u2019]t|\u043d\u0435|\u0431\u0435\u0437|\u043a\u0440\u043e\u043c\u0435|\u0447\u0435\u043c|\u0432\u043c\u0435\u0441\u0442\u043e|\u043f\u0440\u043e\u0442\u0438\u0432|\u0432 \u043e\u0442\u043b\u0438\u0447\u0438\u0435 \u043e\u0442)(?: [^ ,:;.]{1,20}){0,2} $/u

/**
 * What the advice adds later to the option it takes: «(a), and add (b) later», «(a), we can add (b) later when …». Only with a
 * word for adding and one for later, up to the end of the sentence or the reason: «(a), then (b)» takes both. The Russian ones
 * are "add (b) later", "(b) we add later" and "later we add (b)", after "but" or "and".
 */
const ADDED_LATER = ((): RegExp => {
  const option = '(?:(?:option|variant|\\u0432\\u0430\\u0440\\u0438\\u0430\\u043d\\u0442) )?\\([a-h\\u0430-\\u0437]\\)'
  const add = '(?:\\u043c\\u043e\\u0436\\u043d\\u043e )?\\u0434\\u043e\\u0431\\u0430\\u0432(?:\\u0438\\u043c|\\u0438\\u0442\\u044c|\\u043b\\u044e|\\u044c|\\u044c\\u0442\\u0435)'
  const later = '(?:\\u043f\\u043e\\u0437\\u0436\\u0435|\\u043f\\u043e\\u0442\\u043e\\u043c)'
  const forms = [`(?:(?:we|you) )?(?:(?:can|could|will) )?(?:add ${option} later(?: on)?|later add ${option})`, `${add} ${option} ${later}`, `${option} ${add} ${later}`, `${later} ${add} ${option}`, `${option} ${later} ${add}`]
  return new RegExp(`(?:,|,? (?:and|but|\\u0430|\\u0438|\\u043d\\u043e)) (?:${forms.join('|')})(?=[;:.!]|$|,? (?:when|if|once|because|\\u043a\\u043e\\u0433\\u0434\\u0430|\\u0435\\u0441\\u043b\\u0438|\\u043f\\u043e\\u0442\\u043e\\u043c\\u0443 \\u0447\\u0442\\u043e) )`, 'u')
})()

/** The options the first sentence of the advice names by a letter in brackets or after the word that says it is one («option b»), but for the ones it is set against. */
function lettersIn(words: string, options: readonly PollOption[]): number[] {
  const sentence = signs(words.split(/[.?!](?=\s|$)|[\u3002\uFF1F\uFF01\u061F]/, 1)[0]!)
  const named = [...sentence.matchAll(/\(([a-h\u0430-\u0437])\)|(?<!\p{L})(?:option|variant|\u0432\u0430\u0440\u0438\u0430\u043d\u0442) ([a-h\u0430-\u0437])(?![\p{L}\p{N}])/gu)].filter((mark) => !AGAINST.test(sentence.slice(0, mark.index)))
  return named.map((mark) => letterIndex((mark[1] ?? mark[2])!)).filter((i) => i < options.length)
}

/**
 * The option the advice begins with, by its place: its letter in brackets («(b): …», «Option b», «(b) to the balance …» with
 * its label's own first word), also right after the words that choose it («Go with (b)»), else its name, else its letter
 * alone («b: …»). null when it names none, or several: any other letter in brackets in its first sentence that is not set
 * against it.
 */
function advised(advice: string, options: readonly PollOption[]): number | null {
  // A comma stays for what is added later, so nothing but a reason or an end follows the option.
  const words = plain(advice).replace(ADDED_LATER, ',')
  const said = signs(words)
  const names = options.map(({ label }) => plain(signs(label)))
  const named = (text: string): number | null => {
    const hits = names.flatMap((name, i) => (text.startsWith(name) && ENDS.test(text.slice(name.length)) ? [i] : []))
    // Of «Card» and «Card and balance» the longer one is meant.
    return hits.sort((a, b) => names[b]!.length - names[a]!.length)[0] ?? null
  }
  /** The options behind the comma: «Card, balance: both» advises neither. */
  const alone = (i: number, rest: string): number | null => {
    const after = rest.startsWith(names[i]!) ? rest.slice(names[i]!.length) : rest
    const next = after.slice(JOINER.exec(after)?.[0].length ?? after.length)
    const letter = /^\(?([a-h\u0430-\u0437])(?:\)|(?=[,:;.]|$))/u.exec(next)
    const other = letter === null ? named(next) : letterIndex(letter[1]!)
    return other === null || other === i || other >= options.length ? i : null
  }

  const lettered = options.every(({ letter }) => letter !== null)
  const letters = lettered ? lettersIn(words, options) : []
  const chosen = said.slice(CHOOSES.exec(said)?.[0].length ?? 0)
  const bracket = /^(?:(?:option|variant|\u0432\u0430\u0440\u0438\u0430\u043d\u0442) )?(?:\(([a-h\u0430-\u0437])\)|([a-h\u0430-\u0437])\)) ?|^(?:option|variant|\u0432\u0430\u0440\u0438\u0430\u043d\u0442) ([a-h\u0430-\u0437])(?=$|[ ,:;.])/u.exec(chosen)
  if (lettered && bracket !== null) {
    const i = letterIndex((bracket[1] ?? bracket[2] ?? bracket[3])!)
    const rest = chosen.slice(bracket[0].length)
    const word = (text: string): string => text.trim().split(/[ ,.:;]/, 1)[0]!
    if (letters.some((other) => other !== i)) return null
    return i < options.length && (ENDS.test(rest) || CHOSEN.test(rest) || word(rest) === word(names[i]!)) ? alone(i, rest) : null
  }
  const name = named(said)
  if (name !== null) return alone(name, said)
  // «b - it is instant», not «e-mail».
  const bare = lettered ? /^([a-h\u0430-\u0437])(?= ?[–—:,]| -|\. |\.?$)/u.exec(said) : null
  const i = bare === null ? options.length : letterIndex(bare[1]!)
  return i < options.length ? alone(i, said.slice(1)) : null
}

/** The body as it is searched for options: a line of a code block or a quote is somebody's text, and shows none. */
function searched(body: string): string[] {
  const lines = body.split('\n')
  const parts = partsOf(lines)
  return lines.map((line, at) => (parts[at] === 'fenced' || parts[at] === 'quoted' ? '' : line))
}

/** The options a question shows, by the first of three ways that reads; null: none are sure. */
export function optionsOf(title: string, body: string, advice: string): Options | null {
  if (body.length > MAX_BODY || advice.length > MAX_BODY) return null
  const lines = searched(body)
  return lettered(body, lines, advice) ?? listed(body, lines, advice) ?? either(title, body, lines, advice)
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
    while (end > 0 && /[\s,;\u3001\uFF0C\u060C\uFF1B]/.test(text[end - 1]!)) end -= 1
    return text.slice(0, end)
  }
  return cut(cut(piece).replace(/(?:^|[\s,;])(?:or|and|\u0438\u043b\u0438|\u0438|\u043b\u0438\u0431\u043e)$/i, '')).trim()
}

const marksIn = (text: string): RegExpExecArray[] => [...text.matchAll(/(?:^|(?<=[\s*\u3001\uFF0C\u060C\uFF1A]))\(([a-z\u0430-\u044f])\)[ \t]*/gimu)]

/**
 * The text the letters of the options are looked for in: with the answers to other questions covered, where every letter that
 * is left begins its own line. Any other letter beside one («only if Q1 is (a); with (c) there is none») may be a second answer:
 * null where a word or «=» shows that Q1 has one. «Which quarter? (a) Q1 (b) Q2» shows none, and is read as it stands.
 */
function withoutAnswers(text: string): string | null {
  const covered = text.replace(REFERENCE, (reference) => COVER.repeat(reference.length))
  const marks = marksIn(covered)
  if (marks.length > 1 && marks.every(({ index }) => index === 0 || covered[index - 1] === '\n')) return covered
  return [...text.matchAll(REFERENCE)].some(([, between]) => /[\p{L}=]/u.test(between!)) ? null : text
}

/** «(a) … (b) …», in one paragraph or one a line. The letters run from the first one without a gap. */
function lettered(body: string, lines: readonly string[], advice: string): Options | null {
  const text = lines.map((line) => letterLine(line) ?? line).join('\n')
  const read = withoutAnswers(text)
  if (read === null) return null
  const marks = marksIn(read)
  const last = marks.at(-1)
  if (last === undefined || marks.length < 2 || marks.some((mark, i) => letterIndex(mark[1]!) !== i)) return null
  const lineOf = (mark: RegExpMatchArray): number => text.slice(0, mark.index).split('\n').length - 1
  if (hasPoints(lines, lineOf(marks[0]!), lineOf(last))) return null
  let end = text.length
  const options = marks.map((mark, i) => {
    const start = mark.index! + mark[0].length
    const piece = text.slice(start, marks[i + 1]?.index).split(/\n[ \t]*\n/, 1)[0]!
    if (mark !== last) return optionOf(withoutJoiner(piece), mark[1])
    // The last one ends with its line; with its first sentence too, unless it is a name and what is said of it.
    const line = piece.split(/\n(?! {2,})/, 1)[0]!
    end = start + line.length
    const whole = optionOf(withoutJoiner(line), mark[1])
    const alone = mark.index === 0 || text[mark.index! - 1] === '\n'
    if (alone && whole.note !== '' && !/[.?!] /.test(whole.label)) return whole
    const sentence = line.split(/(?<=[^.\s]\s?[.?!])\s+(?=\p{Lu})/u, 1)[0]!
    end = start + sentence.length
    return optionOf(withoutJoiner(sentence.replace(ASKS, '')), mark[1])
  })
  if (!usable(options)) return null
  const recommended = advised(advice, options)
  // «Two risks: (a) …, (b) …. Do we fix both?» asks something else than which one. Asked before them, by the last of them, or
  // after them by a letter («do we take «a»?») is what makes facts a choice, when the advice chooses none: a letter it only
  // names is no ground. Advice that says yes or no answers the last question, so one after them counts before the one above.
  const [before, upTo, after] = [read.slice(0, marks[0]!.index), read.slice(0, end), read.slice(end)].map(signs) as [string, string, string]
  const answersLast = after.includes('?') && YES_OR_NO.test(plain(signs(advice)))
  const asked = (!answersLast && /\?[^.!]*$/.test(before)) || /\?\s*$/.test(upTo) || /^\s*\?/.test(after) || /[(«"“'`][a-h\u0430-\u0437][)»"”'`][^.!?]*\?/iu.test(after)
  if (recommended === null && !asked) return null
  const place = inPlace(body, lines, options, (line) => letterLine(line)?.slice('(a) '.length) ?? null)
  return { options, recommended, ...(place ?? { body, after: '', listed: false }) }
}

/** Whether points without a letter stand among the lettered options or under one, or the letters stand in indented code: nothing sure. */
function hasPoints(lines: readonly string[], first: number, last: number): boolean {
  for (let at = first; at < lines.length; at += 1) {
    const line = lines[at]!
    const under = INDENTED.test(line)
    if (/^(?: {4}|\t)/.test(line) && letterLine(line.trimStart()) !== null) return true
    if (at > first && ITEM.test(line.trimStart()) && letterLine(line) === null && (under || at <= last + 1)) return true
    if (at > last && line.trim() !== '' && !under) return false
  }
  return false
}

/**
 * A list without letters may hold facts. It counts only when it is the only list, one level deep, stands after a line that
 * ends with «:» or «?», and the advice begins with one of its items.
 */
function listed(body: string, lines: readonly string[], advice: string): Options | null {
  const at = lines.flatMap((line, i) => (ITEM.test(line.trimStart()) ? [i] : []))
  const [first] = at
  if (first === undefined || at.length < 2) return null
  /** The indent and the kind of a point; those of one list are equal. */
  const level = (line: string): string => {
    const [, indent, mark] = ITEM.exec(line) ?? []
    return mark === undefined ? '' : `${indent}${mark.replace(/\d+/, '1')}`
  }
  if (level(lines[first]!) === '' || at.some((i) => level(lines[i]!) !== level(lines[first]!))) return null
  let end = at.at(-1)! + 1
  while (end < lines.length && INDENTED.test(lines[end]!)) end += 1
  if (lines.slice(first, end).some((line) => line.trim() !== '' && !ITEM.test(line) && !INDENTED.test(line))) return null
  const before = lines.slice(0, first).findLast((line) => line.trim() !== '') ?? ''
  if (!/[:?]\*{0,2}\s*$/.test(signs(before))) return null
  const options = at.map((from, i) => optionOf([ITEM.exec(lines[from]!)![3], ...lines.slice(from + 1, at[i + 1] ?? end)].join(' ')))
  const recommended = usable(options) ? advised(advice, options) : null
  if (recommended === null) return null
  const place = inPlace(body, lines, options, (line) => ITEM.exec(line)?.[3] ?? null)
  return { options, recommended, ...(place ?? { body, after: '', listed: false }) }
}

/**
 * The body cut around options that are lines of their own, so buttons take the place of those lines; null when a word would
 * be lost by it: an option with code or a link in it, or with more text than its button shows.
 */
function inPlace(body: string, lines: readonly string[], options: readonly PollOption[], item: (line: string) => string | null): Pick<Options, 'body' | 'after' | 'listed'> | null {
  const first = lines.findIndex((line) => item(line) !== null)
  if (first < 0) return null
  const groups: string[][] = []
  let end = first
  for (let at = first; at < lines.length; at += 1) {
    const line = lines[at]!
    const text = item(line)
    if (text !== null) groups.push([text])
    else if (INDENTED.test(line)) groups.at(-1)!.push(line)
    else if (line.trim() !== '') break
    if (line.trim() !== '') end = at + 1
  }
  const same = groups.length === options.length && groups.every((group, i) => {
    const text = group.join(' ')
    const read = optionOf(withoutJoiner(text).replace(ASKS, ''))
    return !/\]\(|:\/\/|```|~~~/.test(text) && read.label === options[i]!.label && read.note === options[i]!.note
  })
  const whole = body.split('\n')
  // A code block between the options has no place on a button.
  if (!same || lines.slice(first, end).some((line, i) => line !== whole[first + i])) return null
  return { body: trimmed(whole.slice(0, first)), after: trimmed(whole.slice(end)), listed: true }
}

/**
 * «X or Y» only where both ends of both parts are visible: the whole title, the words after a colon, or parts marked by
 * bold, code or quotes; and the advice begins with one of them.
 */
function either(title: string, body: string, lines: readonly string[], advice: string): Options | null {
  const flat = lines.join('\n').replace(/\n+/g, ' ')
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
    const recommended = advised(advice, options)
    if (recommended !== null) return { body, after: '', options, listed: false, recommended }
  }
  return null
}
