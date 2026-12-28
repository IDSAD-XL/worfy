// The cleaning of the texts of a Report (worfy-insights ticket 02; ADR-0130): what worfy may tell its developer of a line
// of its own log. It decides what leaves the computer, so it errs on the side of hiding: a word lost is a worse template,
// a word kept may be the name of a client. Nothing here reads or writes a file.
//
// In this order:
// 1. The places in worfy's own code, `<app>/out/main/index.js:12:3`, lose the folder and stay (`out/…`, `src/…`). Only
//    those under the folder this worfy runs from: a Project may have a `src/` of its own.
//    A quoted text with escaped quotes in it goes whole: once a path or a key is replaced, nobody can tell its end.
// 2. Masking with every category and the own words of every Project (src/shared/masking/engine.ts).
// 3. What a pattern knows and Masking leaves in a text on purpose: a secret cut short, an email cut short, a URL whole,
//    an IPv6 address, the name of a Linked machine.
// 4. The names of names.ts: Projects, branches, Epics, the person, the computer. A name of three characters or more goes
//    also inside a word, in any case, with any separators; a shorter one only as a word.
// 5. Every path that is left, relative ones too (`.scratch/<epic>/issues/…`, `<owner>/<repo>`), with the spaces in it.
// 6. Words in another script than Latin, quoted texts, hosts and long ids: worfy says nothing of its own in any of them.
//
// A record is cleaned whole and cut after that, so no cut falls into the middle of a secret this would have known.
//
// `key` is the same text with the names replaced only as whole words. The fingerprint is made of it: with a person called
// Ann «cannot» becomes `c<user>ot` in the text, and the same error would get another fingerprint on her computer.
import { CATEGORIES, exactlyCategories } from '../../shared/masking/categories'
import { maskText } from '../../shared/masking/engine'
import { PlaceholderTable } from '../../shared/masking/placeholders'

/** What a name is of: the tag that stands for it. */
export const NAME_KINDS = ['project', 'branch', 'user', 'machine'] as const
export type NameKind = (typeof NAME_KINDS)[number]

/** What belongs to the person at this computer, as names.ts gathers it. */
export interface PrivateNames {
  /** Folders whose path may have spaces: the home folder, the roots of the Projects, the data folder. */
  folders: readonly string[]
  names: Readonly<Record<NameKind, readonly string[]>>
  /** The own words of Masking of every Project. */
  ownWords: readonly string[]
}

export interface Cleaned {
  text: string
  /** The text the fingerprint is made of: names replaced as whole words only. */
  key: string
}

// ---- 1. worfy's own code ----

/** The private use area: one character stands for a place in the code of worfy while the rest is cleaned. */
const PLACE = 0xe000
const PLACES_MAX = 0x1000
const PLACES = /[\ue000-\uf8ff]/g

const escaped = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')

/** The spellings of a folder in a text: as it is, with the other separator, escaped in JSON, in a URL. */
function spellings(folder: string): string[] {
  const bare = folder.normalize('NFC').replace(/[\\/]+$/, '')
  if (bare.length < 2) return []
  const slashed = bare.replaceAll('\\', '/')
  const encoded = encodeURI(slashed)
  // As a URL has it, on either system: file:///x, file:///C:/x.
  const address = `file://${encoded.startsWith('/') ? '' : '/'}${encoded}`
  const all = [bare, slashed, bare.replaceAll('\\', '\\\\'), address, encoded, bare.replaceAll(' ', '\\ ')]
  // Claude Code names the folder of a Project's transcripts so: `-Users-user-Shop`.
  if (bare.length > 3) all.push(bare.replace(/[^A-Za-z0-9]/g, '-'))
  return [...new Set(all)]
}

const anyOf = (texts: readonly string[]): string => [...texts].sort((a, b) => b.length - a.length).map(escaped).join('|')

// ---- 3. what a pattern knows ----

/** The first letters of known kinds of keys: whatever stands behind them, however short, may be the start of one. */
const KEY_START = /(?<![A-Za-z0-9])(?:gh[pousr]_|github_pat_|glpat-|sk-|[srp]k_|xox[a-z]-|xapp-|AKIA|ASIA|AIza|eyJ|ya29\.|npm_|hf_|dop_v1_|SG\.|whsec_)[^\s"'`‹<]*/g
const PEM = /-----BEGIN [\s\S]*?(?:-----END [A-Z ]*-----|$)/g
/** A value under a name of a secret: Masking leaves a short one or a plain word, which may be all a cut left of a password. */
const NAMED_SECRET = /(\b[\w-]{0,40}(?:pass(?:word|wd|phrase|code)?|pwd|secret|token|api[-_]?key|credentials?)[\w-]{0,40}["']?(?:[^\S\n]{0,3}[=:][^\S\n]{0,3}|(?<=--[\w-]{0,60})[^\S\n]+)["']?)(?!‹|E[A-Z]{3,}\b|[A-Z]\w*Error\b)[^\s"']+/gi
const CREDENTIAL = /\b(Bearer|Basic|Authorization:(?:\s{1,8}(?:bearer|basic|token|digest|apikey))?)\s+(?!‹)\S+/gi
const URL_ = /\b[a-z][a-z0-9+.-]{0,30}:\/\/[^\s"'`]*/gi
const EMAIL = /(?<![^\s"'`()<>[\],;:=‹›])[^\s"'`()<>[\],;:=‹›@]+@[^\s"'`()<>[\],;]*/g
const IP_OF_COLONS = /(?<![0-9A-Za-z:.])(?:[0-9a-f]{0,4}:){3,8}[0-9a-f]{0,4}(?:%\w{1,20})?(?![0-9A-Za-z:])/gi
/** `Machine <id> (<name>)`, as the link writes it: the name is not read anywhere, so it is taken by its place. */
const LINKED_MACHINE = /(\bMachine \S{1,60} )\([^()\n]{1,200}\)/g
/** The id of a Project ends with a hash of its path (src/shared/projects/project-id.ts); it may be one that left the list. */
const PROJECT_ID = /(?<![^\s"'`\\/:,;()<>‹›[\]])(?:[^\s"'`\\/:,;()<>‹›[\]]|<project>)+-[0-9a-f]{8}(?![0-9A-Za-z_-])/g

// ---- 4. names ----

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

interface Name {
  plain: string
  kind: NameKind
  length: number
  /** The pattern of the name, without its bounds. */
  pattern: string
}

function nameOf(kind: NameKind, name: string): Name {
  const plain = plainName(name)
  const separator = plain.length >= JOINED_MIN ? `(?:${SEPARATOR})?` : SEPARATOR
  return { plain, kind, length: name.length, pattern: name.split(SEPARATORS).filter((part) => part !== '').map(escaped).join(separator) }
}

/** The names to look for, each once, the longest first; one of two kinds is of the first. */
function namesToHide(names: PrivateNames['names']): Name[] {
  const seen = new Map<string, Name>()
  for (const kind of NAME_KINDS) {
    for (const raw of names[kind]) {
      const name = raw.normalize('NFC').trim()
      const encoded = /[^\x20-\x7e]/.test(name) ? encodeURIComponent(name) : name
      for (const spelled of new Set([name, encoded])) {
        const plain = plainName(spelled)
        if (plain !== '' && !PUBLIC_NAMES.has(plain) && !seen.has(plain)) seen.set(plain, nameOf(kind, spelled))
      }
    }
  }
  return [...seen.values()].sort((a, b) => b.plain.length - a.plain.length)
}

const WORD_BEFORE = String.raw`(?<![\p{L}\p{N}])`
const WORD_AFTER = String.raw`(?![\p{L}\p{N}])`
/** What stands for a value already: no name is looked for in it. */
const STAND_IN = /(‹[A-Z][A-Z_]{0,40}_[0-9]{1,9}›|<[a-z]+>)/

// ---- 5. paths ----

/** Where an absolute path starts: `/x`, `~/x`, `C:\x`, `\\server`. */
const PATH_START = /(?<![\p{L}\p{N}_.%$>›\\/-])(?:~[\\/]|[A-Za-z]:[\\/]|\\\\|\/)(?=[^\s])/gu
/** A character of a path without quotes around it. */
const PATH_WORD = /(?:[^\s"'`,;()[\]{}<>|]|<[a-z]+>|\\ )+/g
/**
 * Words of worfy's own lines that may follow a path. A path without quotes may have spaces in it, so every other word up
 * to a mark goes with it: `/x/My Secret Shop could not be read`.
 */
const AFTER_PATH = new Set(
  'after again and are as at because before but by can cannot could did does ended failed for from had has have if in into is it its leads may must not of off on or refused so stays than that the then there to took until was were when which while will with would'.split(' '),
)
/** The most words with a space before them that go with a path. */
const PATH_WORDS_MAX = 12

/** The end of the path that starts at `start` of `line`, its marks and spaces included. */
function endOfPath(line: string, start: number): number {
  const quote = line[start - 1] ?? ''
  if (/["'`]/.test(quote)) {
    const close = line.indexOf(quote, start)
    return close === -1 ? line.length : close
  }
  const wordAt = (from: number): number => {
    PATH_WORD.lastIndex = from
    const word = PATH_WORD.exec(line)
    return word !== null && word.index === from ? from + word[0].length : from
  }
  const words: number[] = [wordAt(start)]
  let last = 0
  while (words.length <= PATH_WORDS_MAX) {
    const from = words.at(-1)!
    // A colon, a comma, a bracket or the end of the line ends a path; a dot does not, `My v1. Shop`.
    if (line[from] !== ' ' || line[from - 1] === ':') break
    const end = wordAt(from + 1)
    if (end === from + 1) break
    // Behind a word of worfy's own another path starts: `/a/b to /c/d`.
    if (words.length > 1 && /^(?:[\\/~]|[A-Za-z]:[\\/])/.test(line.slice(from + 1, end)) && AFTER_PATH.has(line.slice(words.at(-2)! + 1, from))) break
    words.push(end)
    if (/[\\/]/.test(line.slice(from, end))) last = words.length - 1
  }
  let index = last
  while (index + 1 < words.length && !AFTER_PATH.has(line.slice(words[index]! + 1, words[index + 1]).replace(/[.:!?]+$/, ''))) index += 1
  return words[index]!
}

/** `line` with every path replaced: absolute ones with the spaces in them, then each word with a separator in it. */
function hidePaths(line: string): string {
  let hidden = ''
  let from = 0
  PATH_START.lastIndex = 0
  for (let match = PATH_START.exec(line); match !== null; match = PATH_START.exec(line)) {
    const end = endOfPath(line, match.index)
    const colon = line[end - 1] === ':' && end > match.index + 1 ? 1 : 0
    hidden += `${line.slice(from, match.index)}<path>`
    from = end - colon
    PATH_START.lastIndex = Math.max(end, match.index + 1)
  }
  return (hidden + line.slice(from)).replace(PATH_WORD, (word) => {
    if (!/[\\/]|%2F|%5C/i.test(word) || /^[\d./:]+$/.test(word)) return word
    return `<path>${/[:.]+$/.exec(word)?.[0] ?? ''}`
  })
}

// ---- 6. the rest ----

/** Hosts of the services worfy itself calls: they are the same on every computer. */
const PUBLIC_HOSTS = new Set(['github.com', 'api.github.com', 'claude.ai', 'anthropic.com', 'api.anthropic.com', 'openai.com', 'api.openai.com', 'chatgpt.com'])
const HOST = /(?<![\p{L}\p{N}_@.-])(?<!^\s{0,16}at (?:async )?)(?:[\p{L}\p{N}_-]{1,63}\.){1,8}(?:com|org|net|io|dev|app|co|ai|eu|ru|de|fr|uk|nl|pl|ua|by|kz|us|me|info|biz|cloud|tech|site|online|shop|store|local|lan|internal|corp|home|test|example)(?![\p{L}\p{N}_-])/gimu
/** A host by its place, however short: `connect to host nas port 22`, `ENOTFOUND nas`. */
const HOST_PLACE = /(\bto host |\bresolve host(?:name)?:? |\bENOTFOUND |\bEAI_AGAIN )([^\s:,<>‹›"'`]+)/gi
/** `@somebody`, and the key of an issue, which begins with that of its project. */
const HANDLE = /(?<![\p{L}\p{N}_.@/-])@[\p{L}\p{N}][\p{L}\p{N}_-]*/gu
const ISSUE_KEY = /(?<![A-Za-z0-9_-])(?!(?:UTF|SHA|ISO|RFC|ADR|AES|RSA|HTTP|ES|CP)-)[A-Z][A-Z0-9]{1,9}-\d{1,7}(?![A-Za-z0-9_-])/g
/** The files of a person: documents, pictures, tables. The names of worfy's own files, `settings.json`, stay. */
const DOCUMENT = /(?<![^\s"'`,;:()[\]{}|])[^\s"'`,;:()[\]{}|]+\.(?:md|mdx|txt|pdf|docx?|xlsx?|pptx?|csv|png|jpe?g|gif|webp|svg|heic|mov|mp4|html?|pem|zip|sqlite)(?![\p{L}\p{N}])/giu
const LONG_ID = /(?<![A-Za-z0-9+=_-])[A-Za-z0-9+=_-]{12,}/g
const WORD = /[\p{L}\p{M}\p{N}_'\u2019-]+/gu
const FOREIGN = /[^\p{ASCII}\p{M}\p{N}_\u2019]/u
/** Text in another script, with the words between two of it and the capitals beside it: a title, a sentence. */
const FOREIGN_TEXT = /(?:(?<![\p{L}\p{N}.])[A-Z][\w-]{0,40} ){0,3}<text>(?:(?:[^\S\n]{1,3}\S{1,40}){0,4}?[^\S\n]{0,3}[-.,:;!?\u2013\u2014\u2026\u00ab\u00bb\u201c\u201d]{0,3}[^\S\n]{0,3}<text>)*(?: [A-Z0-9][\w-]{0,40}){0,3}/gu

/** A quoted text that says nothing of its own: only what stands for something. */
const ONLY_STAND_INS = /^(?:<[a-z]+>|‹[A-Z_]+_\d+›|[\ue000-\uf8ff]|[\s,.:-])*$/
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
const APOSTROPHES = "'\u2019"

/** Whether a quote opens at `at`: an apostrophe stands behind a letter, `doesn't`, `the users' data`. */
const opensAt = (text: string, at: number): boolean => Object.hasOwn(QUOTES, text[at]!) && !(text[at] === "'" && LETTER.test(text[at - 1] ?? ''))

/** Where one of `closing` closes a quote at or behind `from`, -1 when nowhere: an apostrophe inside has a letter behind it. */
function closeOf(text: string, closing: string, from: number): number {
  for (let at = from; at < text.length; at += 1) {
    if (closing.includes(text[at]!) && !(APOSTROPHES.includes(text[at]!) && LETTER.test(text[at + 1] ?? ''))) return at
  }
  return -1
}

/**
 * `text` without the quoted texts that have an escaped quote in them, `"echo \"a b\" now"`, and with the escaped quotes
 * outside of any as plain ones, so that a quote is a quote for all that comes after.
 */
function hideEscapedQuotes(text: string): string {
  if (!/\\["'`]/.test(text)) return text
  let hidden = ''
  let at = 0
  /** The quotes that close nowhere from here on. */
  const unclosed = new Set<string>()
  while (at < text.length) {
    const char = text[at]!
    if (char === '\\') {
      const quoted = /["'`]/.test(text[at + 1] ?? '')
      hidden += quoted ? '' : text.slice(at, at + 2)
      at += quoted ? 1 : 2
      // The quote itself, which opens nothing here.
      if (quoted) hidden += text[at++]!
      continue
    }
    if (!/["'`]/.test(char) || !opensAt(text, at) || unclosed.has(char)) {
      hidden += char
      at += 1
      continue
    }
    let escapes = false
    let close = at + 1
    while (close < text.length && !(text[close] === char && !(char === "'" && LETTER.test(text[close + 1] ?? '')))) {
      if (text[close] === '\\') {
        escapes ||= /["'`]/.test(text[close + 1] ?? '')
        close += 1
      }
      close += 1
    }
    if (escapes) hidden += `${char}<text>${char}`
    else if (close < text.length) hidden += text.slice(at, close + 1)
    else {
      unclosed.add(char)
      hidden += char
    }
    at = escapes || close < text.length ? close + 1 : at + 1
  }
  return hidden
}

/** `text` without what stands in quotes, but for a name of code V8 gives: `(reading 'foo')`. A quote nobody closes goes on to the next line. */
function hideQuoted(text: string): string {
  let open: string | null = null
  return text
    .split('\n')
    .map((line) => {
      if (/^\s{0,16}at \S/.test(line)) {
        open = null
        return line
      }
      let hidden = ''
      let at = 0
      if (open !== null) {
        const close = closeOf(line, open, 0)
        if (close === -1) return '<text>'
        hidden = `<text>${line[close]!}`
        at = close + 1
        open = null
      }
      while (at < line.length) {
        const char = line[at]!
        if (!opensAt(line, at)) {
          hidden += char
          at += 1
          continue
        }
        const closing = QUOTES[char]!
        const close = closeOf(line, closing, at + 1)
        const inside = line.slice(at + 1, close === -1 ? undefined : close)
        const code = close !== -1 && /\((?:reading|setting) $/.test(line.slice(Math.max(0, at - 12), at)) && /^[A-Za-z_$][\w$]{0,60}$/.test(inside)
        hidden += char + (code || ONLY_STAND_INS.test(inside) ? inside : '<text>') + (close === -1 ? closing[0]! : line[close]!)
        if (close === -1) {
          open = closing
          break
        }
        at = close + 1
      }
      return hidden
    })
    .join('\n')
}

/** What is hidden after the names: the same for the text and for its key. */
function hideRest(text: string): string {
  const paths = text.replace(PROJECT_ID, '<project>').split('\n').map(hidePaths).join('\n')
  const words = paths
    .replace(HANDLE, '<user>')
    .replace(ISSUE_KEY, '<id>')
    .replace(HOST_PLACE, (whole, place: string, host: string) => (PUBLIC_HOSTS.has(host.toLowerCase()) ? whole : `${place}<host>`))
    .replace(HOST, (host) => (PUBLIC_HOSTS.has(host.toLowerCase()) ? host : '<host>'))
    .replace(DOCUMENT, '<file>')
    .replace(LONG_ID, (word) => ((word.match(/\d/g) ?? []).length >= 2 && /[A-Za-z]/.test(word) && !/^\d{4}-\d\d-\d\dT\d\d$/.test(word) ? '<id>' : word))
    .replace(WORD, (word) => (FOREIGN.test(word) ? '<text>' : word))
    .replace(FOREIGN_TEXT, '<text>')
  return hideQuoted(words)
}

/** Control characters but for the newline and the tab, the invisible ones, and the private use area. */
const INVISIBLE = /[\p{Cf}\p{Co}\p{Cs}]|[^\P{Cc}\n\t]/gu
// eslint-disable-next-line no-control-regex -- the escape codes of a terminal, which may stand in the middle of a name
const ESCAPE_CODES = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|[@-Z\\-_])/g

/** Cleans the texts of one Report: a value keeps its placeholder within it, as long as worfy runs. */
export class Cleaner {
  private readonly names: readonly Name[]
  private readonly kinds: ReadonlyMap<string, NameKind>
  private readonly folders: RegExp | null
  private readonly ownCode: RegExp

  /** `appFolder`: where the code of this worfy lies, app.getAppPath(). `table`: of the Report; it holds the real values and is never written. */
  constructor(
    private readonly known: PrivateNames,
    appFolder: string,
    private readonly table = new PlaceholderTable(),
  ) {
    this.names = namesToHide(known.names)
    this.kinds = new Map(this.names.map(({ plain, kind }) => [plain, kind]))
    const folders = known.folders.flatMap(spellings)
    this.folders = folders.length === 0 ? null : new RegExp(`(?:${anyOf(folders)})(?![\\p{L}\\p{N}])`, 'giu')
    this.ownCode = new RegExp(String.raw`(?:${anyOf(spellings(appFolder))})[\\/]{1,2}((?:out|src)[\\/][\w@.\\/-]{1,300}(?::\d{1,9}){0,2})`, 'giu')
  }

  /** `text`, a whole record of the log, without what belongs to the person. */
  clean(text: string): Cleaned {
    const places: string[] = []
    const visible = text
      .normalize('NFC')
      .replace(ESCAPE_CODES, '')
      .replace(INVISIBLE, '')
      .replace(this.ownCode, (whole, place: string) => {
        if (place.includes('..') || places.length === PLACES_MAX) return whole
        return String.fromCharCode(PLACE + places.push(place.replaceAll('\\', '/')) - 1)
      })
      .replace(LINKED_MACHINE, '$1(<machine>)')
    const masked = maskText(hideEscapedQuotes(visible), { ...exactlyCategories(CATEGORIES), ownWords: this.known.ownWords }, this.table).text
    let own = masked
      .replace(PEM, '<secret>')
      .replace(CREDENTIAL, '$1 <secret>')
      .replace(NAMED_SECRET, '$1<secret>')
      .replace(KEY_START, '<secret>')
      .replace(URL_, '<url>')
      .replace(EMAIL, '<email>')
      .replace(IP_OF_COLONS, '<ip>')
    // One word in place of a folder with spaces in it: the rest of the path is found from there.
    if (this.folders !== null) own = own.replace(this.folders, '/_')
    // Thousands of branches: only the names that stand in the text at all make a pattern.
    const plain = plainName(own)
    const found = this.names.filter((name) => plain.includes(name.plain))
    const inside = this.hideNames(own, found, true)
    const whole = this.hideNames(own, found, false)
    const back = (cleaned: string): string => cleaned.replace(PLACES, (place) => places[place.charCodeAt(0) - PLACE] ?? '')
    const cleaned = back(hideRest(inside))
    return { text: cleaned, key: whole === inside ? cleaned : back(hideRest(whole)) }
  }

  /** `text` with the names replaced; `inside`: a longer one also in the middle of a word. */
  private hideNames(text: string, found: readonly Name[], inside: boolean): string {
    if (found.length === 0) return text
    const patterns = found.map(({ pattern, length }) => (inside && length >= 3 ? pattern : `${WORD_BEFORE}${pattern}${WORD_AFTER}`))
    const all = new RegExp(patterns.join('|'), 'giu')
    return text
      .split(STAND_IN)
      .map((part, index) => (index % 2 === 1 ? part : part.replace(all, (name) => `<${this.kinds.get(plainName(name)) ?? 'project'}>`)))
      .join('')
  }
}
