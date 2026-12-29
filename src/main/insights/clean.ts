// The cleaning of the texts of a Report (worfy-insights ticket 02; ADR-0130): what worfy may tell its developer of a line
// of its own log. Nothing here reads or writes a file. It answers two texts, for two jobs that must not bend each other:
//
// - `text` is what the Report holds. Nothing of the person may be in it, so in doubt more is hidden: where a value has no
//   mark of its end, everything up to `: ` or the end of the line goes with it. A template that says less is fine.
// - `key` is what the fingerprint is made of (src/shared/insights/fingerprint.ts), and is only hashed. It must be the same
//   on every computer, so a name that is also a word of worfy's own (`session`) stays, and none is looked for in a word.
//
// The same rules make both, each time anew (hidden()): only the names and an odd quote are treated in two ways.
//
// Every rule looks at the text as it was written and only says from where to where a value goes; what any of them found
// is hidden at the end, all at once. So no rule takes a piece out of a value another one would have known.
//
//   quoted texts      from the first quote to the last one of its kind; nothing else is looked for in them
//   secrets, ids      what Masking finds with every category, and what it leaves on purpose: a key or an email cut short
//   connectors        of claude.ai, which the person names there: the kind of the service stays (worfy-polish ticket 586)
//   names             of names.ts: Projects, branches, Epics, the person, the machines, and the own words of Masking
//   paths             absolute, relative, `<owner>/<repo>`; also words in another script than Latin
//   hosts, documents, handles, keys of issues, long ids
//
// The frames of a stack are read apart: one in worfy's own code stays without the folder worfy lies in, for its functions
// and places are worfy's; one in Node stays; of any other only that it was there.
import { CATEGORIES, VALUE_TYPES } from '../../shared/masking/categories'
import { TEXT_MAX, type OutboxReport } from '../../shared/insights/schema'
import { findAllValues } from '../../shared/masking/pairs'
import { isJiraConnector } from '../assistant/sources/jira'
import { slackRecipe } from '../assistant/sources/slack'
import { WORFY_WORDS } from './worfy-words'

/** What a name is of: the tag that stands for it. */
export const NAME_KINDS = ['project', 'branch', 'user', 'machine'] as const
export type NameKind = (typeof NAME_KINDS)[number]

/** What belongs to the person at this computer, as names.ts gathers it. */
export interface PrivateNames {
  /** The home folder, the roots of the Projects, the data folder. */
  folders: readonly string[]
  names: Readonly<Record<NameKind, readonly string[]>>
  /** The own words of Masking of every Project. */
  ownWords: readonly string[]
  /** The claude.ai connectors worfy heard of, as Claude Code names them: `claude.ai Acme Jira`. */
  connectors?: readonly string[]
}

export interface Cleaned {
  text: string
  key: string
}

/** The two texts a cleaning makes. */
type Job = keyof Cleaned

/** From where to where a value goes, and what is written in its place. */
interface Span {
  start: number
  end: number
  tag: string
}

const escaped = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')
const anyOf = (texts: readonly string[]): string => [...texts].sort((a, b) => b.length - a.length).map(escaped).join('|')

/** The spellings of a folder in a text: as it is, with the other separator, in a URL. */
function spellings(folder: string): string[] {
  const bare = folder.normalize('NFC').replace(/[\\/]+$/, '')
  if (bare.length < 2) return []
  const slashed = bare.replaceAll('\\', '/')
  const encoded = encodeURI(slashed)
  // As a URL has it, on either system: file:///x, file:///C:/x.
  return [...new Set([bare, slashed, `file://${encoded.startsWith('/') ? '' : '/'}${encoded}`])]
}

// ---- where a value ends ----

const ERRNO = 'EACCES|EADDRINUSE|EAGAIN|EAI_AGAIN|EBADF|EBUSY|ECONNREFUSED|ECONNRESET|EEXIST|EHOSTUNREACH|EINVAL|EIO|EISDIR|ELOOP|EMFILE|ENAMETOOLONG|ENOENT|ENOSPC|ENOTDIR|ENOTEMPTY|ENOTFOUND|EPERM|EPIPE|EROFS|ETIMEDOUT|EXDEV'
/** Where a value with no mark of its end may end at last: `: `, the code of an error, the line. */
const VALUE_END = new RegExp(String.raw`: | (?:${ERRNO})(?![\w-])|:?(?:\n|$)`, 'g')

function endOfValue(text: string, from: number): number {
  VALUE_END.lastIndex = from
  return VALUE_END.exec(text)?.index ?? text.length
}

/** Where a value began that ends with the word at `at`: the words before it that are none of worfy's are of it, `price list.md`. */
function startOfValue(text: string, at: number): number {
  let start = at
  for (let words = 0; words < 8; words += 1) {
    const before = /(?<=^|\s)([^\s:]{1,60}) $/.exec(text.slice(Math.max(0, start - 62), start))
    if (before === null || WORFY_WORDS.has(before[1]!.toLowerCase())) break
    start -= before[0].length
  }
  return start
}

// ---- quoted texts ----

/** Each opening quote with what may close it. */
const QUOTES: Readonly<Record<string, string>> = {
  '"': '"',
  '`': '`',
  "'": "'",
  '\u201c': '\u201d',
  '\u2018': '\u2019',
  '\u201e': '\u201c\u201d',
  '\u201a': '\u2018\u2019',
  '\u00ab': '\u00bb',
  '\u300c': '\u300d',
  '\u300e': '\u300f',
}
const LETTER = /[\p{L}\p{N}]/u
/** An apostrophe opens nothing behind a letter, `the users' data`, and closes nothing before one, `doesn't`. */
const OPENING = /["`\u201c\u2018\u201e\u201a\u00ab\u300c\u300e]|(?<![\p{L}\p{N}])'/gu
/** The name of code V8 gives, `Cannot read properties of undefined (reading 'shape')`: no text of anyone. */
const NAME_OF_CODE = /(?<=\((?:reading|setting) )'[A-Za-z_$][\w$]{0,60}'\)/y

/**
 * What stands in quotes: up to the last quote of the same kind, for the text between may have quotes itself; up to the end
 * when none closes. In the Report also when they do not come in pairs: the text may have been cut behind the last one.
 */
function quoted(text: string, job: Job): Span[] {
  const spans: Span[] = []
  OPENING.lastIndex = 0
  for (let match = OPENING.exec(text); match !== null; match = OPENING.exec(text)) {
    const open = match.index
    NAME_OF_CODE.lastIndex = open
    const code = NAME_OF_CODE.exec(text)
    if (code !== null) {
      OPENING.lastIndex = open + code[0].length
      continue
    }
    const closing = QUOTES[match[0]]!
    let close = open
    let quotes = 1
    for (let at = open + 1; at < text.length; at += 1) {
      if (!closing.includes(text[at]!) || (/['\u2019]/.test(text[at]!) && LETTER.test(text[at + 1] ?? ''))) continue
      close = at
      quotes += 1
    }
    const end = close === open || (job === 'text' && closing === match[0] && quotes % 2 === 1) ? text.length : close
    if (end > open + 1) spans.push({ start: open + 1, end, tag: '<text>' })
    OPENING.lastIndex = end + 1
  }
  return spans
}

/** `text` with a mark no rule looks for in place of each character of `spans`: the places of all others stay. */
const without = (text: string, spans: readonly Span[]): string => replaced(text, spans, ({ start, end }) => '\0'.repeat(end - start))

/** `text` with each of `spans`, in order and apart from each other, replaced. */
function replaced(text: string, spans: readonly Span[], by: (span: Span) => string): string {
  let written = ''
  let from = 0
  for (const span of spans) {
    written += text.slice(from, span.start) + by(span)
    from = span.end
  }
  return written + text.slice(from)
}

// ---- connectors of claude.ai ----

/** Before a name, `claude.ai Acme Jira`; not before one that is hidden already, nor what worfy says of claude.ai itself. */
const CONNECTOR = /claude\.ai (?!<(?:jira|slack|other)>|\u2192 Settings|connector for it:|connectors failed \()/g
/**
 * What worfy writes behind a name, the reasons of a failed check behind a colon among it. A name may have a colon, a line
 * break or any word, so nothing else ends one.
 */
const BEHIND_CONNECTOR =
  String.raw` is (?:connected|failed|needs-auth|pending|disabled|unknown)(?![\w-])| has no (?:address Claude Code|read tool the recipe)| take (?:\d|<n>)|\) next to ` +
  '|: (?:check the network|the call (?:did not|was refused|gave no|failed)|the check stopped|the answer is|the search for your|its (?:connector (?:is|has|gives|claude)|time was)|every entry of|no connector gives' +
  '|Claude Code (?:did|gave|started|ended|failed|listed)|starting Claude Code|reading the context|recording the items|listing the claude)'
const AFTER_CONNECTOR = new RegExp(BEHIND_CONNECTOR)
/** The name as Claude Code writes it in the name of a tool, `mcp__claude_ai_Acme_Jira__search`: without two `_` in a row. */
const CONNECTOR_OF_TOOL = /claude_ai_(?!<)((?:(?!__)[\w-])+)/dg

/** The kind of the connector `name`, by the functions the Assistant finds its sites with. */
const connectorTag = (name: string): string => (isJiraConnector(name) ? '<jira>' : slackRecipe.isConnector(name) ? '<slack>' : '<other>')

/**
 * Finds the connectors worfy knows by their names, `claude.ai Acme Jira`; null without one. The longest first, and only
 * whole: behind it stands what worfy writes, the next name or the end. So `claude.ai Jira` is not found in a name it begins.
 */
function connectorsByName(names: readonly string[]): RegExp | null {
  const known = names.map(plain).filter((name) => /^claude\.ai \S/.test(name))
  return known.length === 0 ? null : new RegExp(String.raw`(?:${anyOf([...new Set(known)])})(?=$|[\n)]|[;,] claude\.ai |${BEHIND_CONNECTOR})`, 'g')
}

/** The connectors in `text` that `known` finds. */
const byKnownConnector = (text: string, known: RegExp | null): Span[] =>
  known === null ? [] : [...text.matchAll(known)].map(({ 0: name, index }) => ({ start: index + 'claude.ai '.length, end: index + name.length, tag: connectorTag(name) }))

/** The other connectors in `text`, from which the `known` ones are taken out (without). */
function byConnector(text: string, known: readonly Span[]): Span[] {
  const spans: Span[] = []
  const found = new Set(known.map(({ start }) => start))
  for (const { 0: before, index } of text.matchAll(CONNECTOR)) {
    const start = index + before.length
    if (found.has(start)) continue
    // Up to the next one at most: each character is looked at once, however many there are.
    const next = text.indexOf('claude.ai ', start)
    const value = next === -1 ? text.slice(start) : text.slice(start, next)
    let end = AFTER_CONNECTOR.exec(value)?.index ?? value.length
    if (end === value.length) while (end > 0 && ' ;,'.includes(value[end - 1]!)) end -= 1
    spans.push({ start, end: start + end, tag: connectorTag(before + value.slice(0, end)) })
  }
  for (const match of text.matchAll(CONNECTOR_OF_TOOL)) {
    const [start, end] = match.indices![1]!
    spans.push({ start, end, tag: connectorTag(`claude.ai ${match[1]!.replaceAll('_', ' ')}`) })
  }
  return united(spans)
}

/**
 * `report`, which waits to be sent, with no name of a connector in its texts: one an earlier worfy wrote may have it.
 * `connectors`: those worfy knows (PrivateNames). Its fingerprints stay. The sending asks this before each Report
 * (worfy-insights ticket 05).
 */
export function withoutConnectorNames(report: OutboxReport, connectors: readonly string[]): OutboxReport {
  const names = connectorsByName(connectors)
  const hidden = (text: string): string => {
    const known = byKnownConnector(text, names)
    return replaced(text, united([...known, ...byConnector(without(text, known), known)]), ({ tag }) => tag).slice(0, TEXT_MAX)
  }
  const errors = report.errors.map((group) => ({
    ...group,
    template: hidden(group.template),
    examples: group.examples.map(hidden),
    ...(group.context === undefined ? {} : { context: group.context.map(hidden) }),
  }))
  return { ...report, errors }
}

// ---- what a pattern knows ----

/** Hosts of the services worfy itself calls: they are the same on every computer. */
const PUBLIC_HOSTS = new Set(['github.com', 'api.github.com', 'claude.ai', 'anthropic.com', 'api.anthropic.com', 'openai.com', 'api.openai.com', 'chatgpt.com'])

/** Each hides its first group, or the whole match without one. */
const PATTERNS: readonly (readonly [pattern: RegExp, tag: string])[] = [
  [/-----BEGIN [\s\S]*?(?:-----END [A-Z ]*-----|$)/dg, '<secret>'],
  [/\b(?:Bearer|Basic|Authorization:(?:\s{1,8}(?:bearer|basic|token|digest|apikey))?)\s+(\S+)/dgi, '<secret>'],
  // A value under a name of a secret: Masking leaves a short one or a plain word, which may be all a cut left of a password.
  [/\b[\w-]{0,40}(?:pass(?:word|wd|phrase|code)?|pwd|secret|token|api[-_]?key|credentials?)[\w-]{0,40}(?:[^\S\n]{0,3}[=:][^\S\n]{0,3}|(?<=--[\w-]{0,60})[^\S\n]+)(?!E[A-Z]{3,}\b|[A-Z]\w*Error\b)([^\s"'\0]+)/dgi, '<secret>'],
  // The first letters of known kinds of keys: whatever stands behind them, however short, may be the start of one.
  [/(?<![A-Za-z0-9])(?:gh[pousr]_|github_pat_|glpat-|sk-|[srp]k_|xox[a-z]-|xapp-|AKIA|ASIA|AIza|eyJ|ya29\.|npm_|hf_|dop_v1_|SG\.|whsec_)[^\s"'`<]*/dg, '<secret>'],
  [/(?<![^\s"'`()<>[\],;:=])[^\s"'`()<>[\],;:=@]+@[^\s"'`()<>[\],;]*/dg, '<email>'],
  [/(?<![0-9A-Za-z:.])(?:[0-9a-f]{0,4}:){3,8}[0-9a-f]{0,4}(?:%\w{1,20})?(?![0-9A-Za-z:])/dgi, '<ip>'],
  // Names by their place, as worfy writes them: of a machine that is no longer linked, of a Card, of a topic of a Product Session.
  [/\bMachine \S{1,60} \((.{1,200})\)/dg, '<machine>'],
  [/\bCard (\S+) of /dg, '<id>'],
  [/\bProduct Session topic (.+?)(?=: | (?:[A-Z]\w*)?Error\b|$)/dgm, '<file>'],
  [/(?<![\p{L}\p{N}_.@/-])@[\p{L}\p{N}][\p{L}\p{N}_-]*/dgu, '<user>'],
  // The key of an issue, which begins with that of its project.
  [/(?<![A-Za-z0-9_-])(?!(?:UTF|SHA|ISO|RFC|ADR|AES|RSA|HTTP|ES|CP)-)[A-Z][A-Z0-9]{1,9}-\d{1,7}(?![A-Za-z0-9_-])/dg, '<id>'],
  // A host by its place, however short; and by the usual ends of one.
  [/\b(?:to host|resolve host(?:name)?:?|connect(?:ed|ion)? to|closed by|reset by|refused by|ENOTFOUND|EAI_AGAIN|ECONNREFUSED) (?=[^\s:,<>"'`\0]*[.\d-]|\S+ port\b)([^\s:,<>"'`\0]+)/dgi, '<host>'],
  [/\b(?:to host|resolve host(?:name)?:?|ENOTFOUND|EAI_AGAIN) ([^\s:,<>"'`\0]+)/dgi, '<host>'],
  [/(?<![\p{L}\p{N}_@.-])(?:[\p{L}\p{N}_-]{1,63}\.){1,8}(?:com|org|net|io|dev|app|co|ai|eu|ru|de|fr|uk|nl|pl|ua|by|kz|us|me|info|biz|cloud|tech|site|online|shop|store|local|lan|internal|corp|home|test|example)(?![\p{L}\p{N}_-])/dgiu, '<host>'],
]
/** A run of letters and digits of twelve characters or more with both, but for the start of a time. */
const LONG_ID = /(?<![A-Za-z0-9+=_-])(?!\d{4}-\d\d-\d\dT\d\d(?!\d))[A-Za-z0-9+=_-]{12,}/g
/** The files of a person: documents, pictures, tables. The names of worfy's own files, `settings.json`, stay. */
const DOCUMENT = /(?<![^\s"'`,;:()[\]{}|])[^\s"'`,;:()[\]{}|\0]+\.(?:md|mdx|txt|pdf|docx?|xlsx?|pptx?|csv|png|jpe?g|gif|webp|svg|heic|mov|mp4|html?|pem|zip|sqlite)(?![\p{L}\p{N}])/giu
/** The id of a Project ends with a hash of its path (src/shared/projects/project-id.ts); its name before that may have spaces. */
const PROJECT_HASH = /-[0-9a-f]{8}(?![\w-])/g

function byPattern(text: string): Span[] {
  const spans: Span[] = []
  for (const [pattern, tag] of PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      if (tag === '<host>' && PUBLIC_HOSTS.has((match[1] ?? match[0]).toLowerCase())) continue
      const [start, end] = match.indices![1] ?? match.indices![0]!
      spans.push({ start, end, tag })
    }
  }
  for (const { 0: id, index } of text.matchAll(LONG_ID)) {
    if ((id.match(/\d/g) ?? []).length >= 2 && /[A-Za-z]/.test(id)) spans.push({ start: index, end: index + id.length, tag: '<id>' })
  }
  for (const { 0: document, index } of text.matchAll(DOCUMENT)) spans.push({ start: startOfValue(text, index), end: index + document.length, tag: '<file>' })
  return spans
}

/** What Masking finds, with every category; its own words are looked for with the names. */
const byMasking = (text: string): Span[] =>
  findAllValues(text, new Set(CATEGORIES), []).map(({ start, end, type }) => {
    const category = VALUE_TYPES[type]
    return { start, end, tag: category === 'secrets' ? '<secret>' : category === 'identifiers' ? '<id>' : `<${type.replaceAll('_', '').toLowerCase()}>` }
  })

// ---- paths and words in another script ----

/** Words worfy writes with a slash between them. */
const isPairOfWorfy = (word: string): boolean => /^[a-z]+\/[a-z]+$/.test(word) && word.split('/').every((part) => WORFY_WORDS.has(part))
/** What may follow a folder worfy names whole. Any other word may be a part of a longer name: `/x/Shop of Ann`. */
const AFTER_FOLDER = String.raw`(?=: |:?(?:\n|$)| (?:could|cannot|can|is|are|was|were|has|had|have|does|did|will|would|may|must|failed|holds?|has|${ERRNO})(?![\w-]))`

/**
 * A path has no mark of its end: whatever stands behind it may be of it, `/x/Contracts (Ann, 2026) of May.pdf`. So it goes on
 * up to the end of a value; a known folder ends where one of worfy's verbs follows. The same for a word in another script.
 * A word that is only of `names` has its end: a branch `fix/price`, a Project with a Russian name.
 */
function byPath(text: string, folder: RegExp | null, names: readonly Span[]): Span[] {
  const spans: Span[] = []
  const others = without(text, names)
  const word = /[^\s\0]+/g
  for (let match = word.exec(text); match !== null; match = word.exec(text)) {
    const [whole] = match
    const start = match.index + /^[([{<]*/.exec(whole)![0].length
    const bare = whole.slice(start - match.index)
    if (/^(?!file:)[a-z][a-z0-9+.-]{0,30}:\/\//i.test(bare)) {
      spans.push({ start, end: match.index + whole.length, tag: '<url>' })
      continue
    }
    const isPath = /[\\/]|%2F|%5C/i.test(bare) && !/^[\d./:)\]}\\]+$/.test(bare) && !isPairOfWorfy(bare)
    const isForeign = !isPath && /[^\P{L}\p{ASCII}]/u.test(bare)
    if (!isPath && !isForeign) continue
    if (/^[\0\\/.:;,!?)\]}]*$/.test(others.slice(start, match.index + whole.length))) {
      spans.push({ start, end: match.index + whole.replace(/[.:;,!?)\]}]+$/, '').length, tag: '<path>' })
      continue
    }
    let end = endOfValue(text, start)
    if (folder !== null && isPath) {
      folder.lastIndex = start
      end = start + (folder.exec(text)?.[0].length ?? end - start)
    }
    spans.push({ start: isForeign ? startOfValue(text, start) : start, end, tag: isPath ? '<path>' : '<text>' })
    word.lastIndex = Math.max(end, word.lastIndex)
  }
  return spans
}

// ---- names ----

/**
 * Names that say nothing of the person: worfy and its Vendors, the usual names of a main branch, the usual user of a
 * machine. Replacing them would take «the main process» apart, on some computers only.
 */
const PUBLIC_NAMES = new Set(['worfy', 'claude', 'codex', 'anthropic', 'openai', 'github', 'main', 'master', 'develop', 'dev', 'trunk', 'head', 'origin', 'localhost', 'user', 'root', 'admin', 'administrator', 'runner'])

/** The separators a name may be written with: `acme shop`, `acme-shop`, `AcmeShop`, `acme%20shop`. */
const SEPARATORS = /(?:[\s._+\\/-]|%20)+/g
const SEPARATOR = String.raw`(?:[\s._+\\/-]|%20){1,2}`
/** A name in its one form: without separators, in lower case. */
const plainName = (name: string): string => name.replace(SEPARATORS, '').toLowerCase()
/** A name at least so long may stand without its separators: `ab` of a branch `a-b` is in half of all words. */
const JOINED_MIN = 6
const WORD_BEFORE = String.raw`(?<![\p{L}\p{N}])`
const WORD_AFTER = String.raw`(?![\p{L}\p{N}])`

interface Name {
  plain: string
  tag: string
  name: string
}

/** The names to look for, each once; one of two kinds is of the first. */
function namesToHide({ names, ownWords, folders }: PrivateNames): Name[] {
  const seen = new Map<string, Name>()
  const add = (raw: string, tag: string): void => {
    const name = raw.normalize('NFC').trim()
    for (const spelled of new Set([name, /[^\x20-\x7e]/.test(name) ? encodeURIComponent(name) : name])) {
      const plain = plainName(spelled)
      if (plain !== '' && !PUBLIC_NAMES.has(plain) && !seen.has(plain)) seen.set(plain, { plain, tag, name: spelled })
    }
  }
  for (const kind of NAME_KINDS) for (const name of names[kind]) add(name, `<${kind}>`)
  for (const word of ownWords) add(word, '<word>')
  // Claude Code names the folder of a Project's transcripts so: `-Users-user-Shop`.
  for (const folder of folders) if (folder.length > 3) add(folder.replace(/[^A-Za-z0-9]/g, '-'), '<path>')
  return [...seen.values()]
}

/**
 * The Report hides a name of three characters or more also inside a word, in any case and with any separators. The key takes
 * it only as a word, and one made of words of worfy's own only as it is written: `session-store` is not `session store`.
 */
function patternOf({ plain, name, tag }: Name, job: Job): RegExp {
  const parts = name.split(SEPARATORS).filter((part) => part !== '')
  const separator = plain.length >= JOINED_MIN ? `(?:${SEPARATOR})?` : SEPARATOR
  // The name Claude Code gives a folder, with what lies in it.
  if (tag === '<path>') return new RegExp(`${escaped(name)}[^\\s\\0]*`, 'giu')
  const pattern = job === 'key' && parts.every((part) => WORFY_WORDS.has(part.toLowerCase())) ? escaped(name) : parts.map(escaped).join(separator)
  return new RegExp(job === 'text' && name.length >= 3 ? pattern : `${WORD_BEFORE}${pattern}${WORD_AFTER}`, 'giu')
}

function byName(text: string, names: readonly Name[], job: Job): Span[] {
  // Thousands of branches: only the names that stand in the text at all make a pattern.
  const plain = plainName(text)
  const looked = names.filter((name) => plain.includes(name.plain))
  return united(looked.flatMap((name) => Array.from(text.matchAll(patternOf(name, job)), ({ 0: found, index }) => ({ start: index, end: index + found.length, tag: name.tag }))))
}

/** The ids of Projects that are not in the list any more: with all that stands before them, for a name may have any words in it. */
function byHash(text: string, known: readonly Span[]): Span[] {
  const spans: Span[] = []
  for (const { 0: hash, index } of text.matchAll(PROJECT_HASH)) {
    const end = index + hash.length
    if (known.some((span) => span.start <= index && span.end >= end)) continue
    const before = text.slice(0, index)
    spans.push({ start: Math.max(before.lastIndexOf('\n') + 1, before.lastIndexOf(': ') === -1 ? 0 : before.lastIndexOf(': ') + 2, before.lastIndexOf('\0') + 1), end, tag: '<project>' })
  }
  return spans
}

// ---- all of them ----

/** Spans in the order of the text, those that touch the same character as one, with the tag of the first. */
function united(spans: readonly Span[]): Span[] {
  const apart: Span[] = []
  for (const span of spans.filter(({ start, end }) => end > start).sort((a, b) => a.start - b.start || b.end - a.end)) {
    const last = apart.at(-1)
    if (last === undefined || span.start >= last.end) apart.push({ ...span })
    else last.end = Math.max(last.end, span.end)
  }
  return apart
}

/** Control characters but for the newline and the tab, and the invisible ones. */
const INVISIBLE = /[\p{Cf}\p{Co}\p{Cs}]|[^\P{Cc}\n\t]/gu
// eslint-disable-next-line no-control-regex -- the escape codes of a terminal, which may stand in the middle of a name
const ESCAPE_CODES = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|[@-Z\\-_])/g

/** A frame in worfy's own code, by the pattern of what stands before `out/` or `src/` in it. */
const frameOfWorfy = (folder: string): RegExp => new RegExp(String.raw`^(\s{0,16}at (?:[\w$.#<>[\] ]{1,200} \()?)${folder}((?:out|src)[\\/](?!.*\.\.)[\w@.\\/-]{1,300}:\d{1,9}:\d{1,9}\)?)$`, 'iu')
/** The same frame once it was cleaned: without the folder. Only in a text that was cleaned before; in any other it may be anyone's. */
const CLEANED_FRAME = frameOfWorfy('')
/** Any line of a stack: it says where. A text of a person that begins with `at` does not. */
const FRAME = /^\s{0,16}at \S.*(?::\d{1,9}:\d{1,9}\)?|\((?:native|<anonymous>|index \d{1,9})\))$/
const FRAME_OF_NODE = /^\s{0,16}at (?:[\w$.#<>[\] ]{1,200} \()?(?:node:[\w/.-]{1,200}:\d{1,9}:\d{1,9}|native|<anonymous>|index \d{1,9})\)?$/

/** `text` as the rules look at it: one form of Unicode, no escape codes, nothing invisible. */
const plain = (text: string): string => text.normalize('NFC').replace(ESCAPE_CODES, '').replace(INVISIBLE, '')

/** Cleans texts by one set of names. */
export class Cleaner {
  private readonly names: readonly Name[]
  private readonly connectors: RegExp | null
  private readonly folder: RegExp | null
  private readonly ownFrame: RegExp
  /** The beginnings of the names, for withoutCutName(). */
  private beginnings: ReadonlySet<string> | undefined

  /** `appFolder`: where the code of this worfy lies, app.getAppPath(). */
  constructor(known: PrivateNames, appFolder: string) {
    this.names = namesToHide(known)
    this.connectors = connectorsByName(known.connectors ?? [])
    const folders = known.folders.flatMap(spellings)
    this.folder = folders.length === 0 ? null : new RegExp(`(?:${anyOf(folders)})${AFTER_FOLDER}`, 'iuy')
    this.ownFrame = frameOfWorfy(String.raw`(?:${anyOf(spellings(appFolder))})[\\/]{1,2}`)
  }

  /** `text`, whose end a limit cut off, without the beginning of a name that stands there: the rest of the name is gone, so clean() does not find it. */
  withoutCutName(text: string): string {
    this.beginnings ??= new Set(this.names.flatMap(({ plain }) => Array.from({ length: plain.length }, (_, index) => plain.slice(0, index + 1))))
    for (let at = 0; at < text.length; at += 1) if (this.beginnings.has(plainName(text.slice(at)))) return text.slice(0, at)
    return text
  }

  /** `text`, what a whole record of the log says behind its label, without what belongs to the person. `again`: it was cleaned before. */
  clean(text: string, again = false): Cleaned {
    const parts: Cleaned[] = []
    let said: string[] = []
    const endOfText = (): void => {
      const whole = said.join('\n')
      if (said.length > 0) parts.push({ text: this.hidden(whole, 'text'), key: this.hidden(whole, 'key') })
      said = []
    }
    for (const line of plain(text).split('\n')) {
      if (!FRAME.test(line)) {
        said.push(line)
        continue
      }
      endOfText()
      const own = this.ownFrame.exec(line) ?? (again ? CLEANED_FRAME.exec(line) : null)
      const frame = own !== null ? own[1]! + own[2]!.replaceAll('\\', '/') : FRAME_OF_NODE.test(line) ? line : '    at <path>'
      parts.push({ text: frame, key: frame })
    }
    endOfText()
    return { text: parts.map((part) => part.text).join('\n'), key: parts.map((part) => part.key).join('\n') }
  }

  /** A text without frames, as `job` needs it. */
  private hidden(text: string, job: Job): string {
    // The known ones before the quotes: a name may have one of its own.
    const known = byKnownConnector(text, this.connectors)
    const unnamed = without(text, known)
    const quotes = quoted(unnamed, job)
    const unquoted = without(unnamed, quotes)
    const others = byConnector(unquoted, known)
    const connectors = [...known, ...others]
    const rest = without(unquoted, others)
    const names = byName(rest, this.names, job)
    const hiding = job === 'text' ? names : names.filter(({ start, end }) => !WORFY_WORDS.has(rest.slice(start, end).toLowerCase()))
    const values = [...connectors, ...quotes, ...hiding, ...byMasking(rest), ...byPattern(rest), ...byPath(rest, this.folder, names), ...byHash(rest, names)]
    return replaced(text, united(values), ({ tag }) => tag)
  }
}
