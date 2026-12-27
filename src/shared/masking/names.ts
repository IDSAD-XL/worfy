// The names of secrets the detectors do not read by themselves (worfy-polish ticket 513): in Russian, Ukrainian, German,
// French, Spanish and Polish, and English ones of two words (`API key: ...`). One list for every reader: a pair in a text
// (findNamed), a column of a table (findNamedColumns in dumps.ts) and the name of a field of Jira (secretNameOf).
//
// findNamed has no patterns of its own for a value: it writes a name the detectors know over each of these, as long as the
// name was, and lets them read the lines around it. So a value ends in every form (`.env`, YAML, JSON, a URL) where it ends
// after `password`. But a word of an ordinary text follows such a name far more often than a password does, so what they
// find is taken only when it looks like a secret (looksLikeSecret).
//
// A word that names much besides secrets is no name here by itself: the words for a key (klyuch, Schluessel, cle, clave,
// klucz) only with what the key is for, the Spanish `secreto` only as that of a client, the French `identifiants`, which are
// ids too, and the German Geheimnis not at all.
//
// No DOM, no Node API; of Masking it imports only words.ts and placeholders.ts, so the detectors may use it.
import type { ValueType } from './categories'
import type { Found } from './detectors'
import { PLACEHOLDER } from './placeholders'
import {
  AMOUNT,
  FILE_NAME,
  FILE_OR_VERSION_OR_TIME,
  isCallWithNumbers,
  isNameOfSecret,
  isPathOfCode,
  MIXED_CASE,
  PATH_OF_CODE,
  TYPE_OR_NUMBER,
  TYPE_WITH_DIGIT,
} from './words'

// ---- the list ----

/** How German writes an umlaut without one. */
const UMLAUTS: Readonly<Record<string, string>> = { '\u00e4': 'ae', '\u00f6': 'oe', '\u00fc': 'ue' }
/**
 * `words` as a pattern: a letter with an accent composed or decomposed (NFC, NFD) or without its accent, as in the name of a
 * variable, a space as one or two characters that may stand between two words, and `~` as spaces only: with `_` or `-` the
 * detectors know the name. No flag `u`: it makes the search four times slower.
 */
const pattern = (words: string): string =>
  words
    .replace(/[\u0080-\uffff]/g, (letter) => {
      const [base = letter, mark = ''] = letter.normalize('NFD')
      // The Polish l with a stroke has no decomposed form.
      if (mark === '') return letter === '\u0142' ? '[\u0142l]' : letter
      return `(?:${letter}|${UMLAUTS[letter] === undefined ? '' : `${UMLAUTS[letter]}|`}${base}${mark}?)`
    })
    .replaceAll(' ', '[ \\u00a0\\u202f_-]{1,2}')
    .replaceAll('~', '[ \\u00a0\\u202f]{1,2}')

// The Russian and Ukrainian words are written as escapes: code is ASCII (scripts/check-cyrillic.mjs).
/** The endings of token, sekret and klyuch, but for those of the genitive. */
const RU_CASES = '(?:\u0430\u043c\u0438|\u0430\u043c|\u0430\u0445|\u043e\u043c|\u0435\u043c|\u044b|\u0438|\u0456|\u0443|\u0435)?'
/** Those of the genitive: of the singular, and of the plural in both languages. */
const RU_GENITIVE = '(?:\u0430|\u043e\u0432|\u0435\u0439|\u0456\u0432)'
/** parol, with its cases. */
const RU_PASSWORD = '\u043f\u0430\u0440\u043e\u043b(?:\u044f\u043c\u0438|\u044f\u043c|\u044f\u0445|\u0435\u043c|\u0435\u0439|\u044c|\u044f|\u0438|\u0456\u0432|\u0456|\u044e|\u0435)'
const RU_TOKEN = `\u0442\u043e\u043a\u0435\u043d(?:${RU_GENITIVE}|${RU_CASES})`
const RU_KEY = `\u043a\u043b\u044e\u0447(?:${RU_GENITIVE}|${RU_CASES})`
/** API, also in Cyrillic; dostupa, shifrovaniya, podpisi, litsenzii and the Ukrainian dostupu, shyfruvannya, pidpysu, litsenziyi. */
const RU_KEY_OF =
  '(?:api|\u0430\u043f\u0438|\u0434\u043e\u0441\u0442\u0443\u043f[\u0430\u0443]|\u0448\u0438\u0444\u0440\u043e\u0432\u0430\u043d\u0438\u044f|\u0448\u0438\u0444\u0440\u0443\u0432\u0430\u043d\u043d\u044f|\u043f\u043e\u0434\u043f\u0438\u0441\u0438|\u043f\u0456\u0434\u043f\u0438\u0441\u0443|\u043b\u0438\u0446\u0435\u043d\u0437\u0438\u0438|\u043b\u0456\u0446\u0435\u043d\u0437\u0456\u0457)'
/** The endings of an adjective before klyuch: sekretny, privatny, zakryty, litsenzionny and the Ukrainian ones. */
const RU_ADJECTIVE =
  '(?:\u044b\u0439|\u0438\u0439|\u043e\u0433\u043e|\u043e\u043c\u0443|\u044b\u043c\u0438|\u0438\u043c\u0438|\u044b\u043c|\u0438\u043c|\u043e\u043c|\u044b\u0435|\u044b\u0445|\u0438\u0445|\u0456)'
/** uchyotnye dannye, oblikovi dani: credentials. */
const RU_CREDENTIALS =
  '\u0443\u0447\u0451\u0442\u043d(?:\u044b\u0435|\u044b\u0445|\u044b\u043c\u0438|\u044b\u043c) \u0434\u0430\u043d\u043d(?:\u044b\u0435|\u044b\u0445|\u044b\u043c\u0438|\u044b\u043c)|' +
  '\u043e\u0431\u043b\u0456\u043a\u043e\u0432(?:\u0456|\u0438\u0445|\u0438\u043c\u0438|\u0438\u043c) \u0434\u0430\u043d(?:\u0456|\u0438\u0445|\u0438\u043c\u0438|\u0438\u043c)'
/** What a key is for in French and in Spanish. */
const FR_KEY_OF = "(?:(?:(?:de l|d)['\u2019])?(?:api|acc\u00e8s)|secr\u00e8tes?|priv\u00e9es?|de chiffrement|de licence)"
const ES_KEY_OF = '(?:(?:de(?: la)? )?(?:api|acceso|cifrado|licencia)|secretas?|privadas?)'
/** The Polish key with its cases, and what it is for. */
const PL_KEY = 'klucz(?:ami|owi|om|ach|em|a|y|e|u)?'
const PL_KEY_OF = '(?:api|dost\u0119pu|szyfrowania|prywatn(?:y|ego|ym)|licencyjn(?:y|ego|ym))'

/**
 * The names. The time of a search grows with the length of this list, so names that start alike are one line of it. Each
 * is of a password, of a token or of another secret by typeOf.
 */
const NAMES = [
  RU_PASSWORD,
  RU_TOKEN,
  // sekret, sekretny klyuch
  `\u0441\u0435\u043a\u0440\u0435\u0442(?:\u043d${RU_ADJECTIVE} ${RU_KEY}|${RU_GENITIVE}|${RU_CASES})`,
  `(?:\u043f\u0440\u0438\u0432\u0430\u0442\u043d|\u0437\u0430\u043a\u0440[\u044b\u0438]\u0442|\u043b[\u0438\u0456]\u0446\u0435\u043d\u0437(?:\u0438\u043e\u043d|\u0456\u0439)\u043d)${RU_ADJECTIVE} ${RU_KEY}`,
  `${RU_KEY} ${RU_KEY_OF}`,
  `\u0430\u043f\u0438 ${RU_KEY}`,
  RU_CREDENTIALS,
  // "API key", and the German and the Russian name of one.
  `api(?:~token| tokens|~key| keys| ${RU_KEY}|(?: )?schl\u00fcssels?)`,
  '(?:access|auth|refresh|bearer|session|secret|private|signing|encryption|licen[cs]e|master|client|app|service account)(?:~token| tokens|~key| keys|~secret| secrets)',
  'pass(?:w(?:ort|\u00f6rt)(?:ern|er|es|e|s)?|(?: )?phrases?|codes?)',
  'kennw(?:ort|\u00f6rt)(?:ern|er|es|e|s)?',
  '(?:zugriffs|zugangs|geheim|lizenz|verschl\u00fcsselungs|(?:geheim|privat)e[rmns]? )(?: )?schl\u00fcssels?|zugangsdaten',
  'm(?:ots? de passe|dp)',
  'jetons?',
  `c(?:red(?:entials?|s|encial(?:es)?)|ontrase\u00f1as?|l(?:\u00e9|ef)s? ${FR_KEY_OF}|laves? ${ES_KEY_OF})`,
  "tokens?(?:(?= (?:del?|du|para|f\u00fcr|d['\u2019]))| dost\u0119pu)",
  'secretos? del? cliente',
  'ha(?:s(?:\u0142ami|\u0142em|\u0142om|\u0142ach|\u0142o|\u0142a|\u0142u|e\u0142)|\u015ble)',
  `${PL_KEY} ${PL_KEY_OF}`,
  `tajn(?:y|ego|ym) ${PL_KEY}`,
  'dan(?:e|ych|ymi) logowania',
]
const NO_LETTER_BEHIND = '(?![A-Za-z\\u00c0-\\u024f\\u0300-\\u036f\\u0400-\\u052f])'
/** Any of the names. What stands before one, isOwnName reads. */
const NAME = new RegExp(`(?:${NAMES.map(pattern).join('|')})${NO_LETTER_BEHIND}`, 'gi')

type SecretType = 'PASSWORD' | 'TOKEN' | 'SECRET'
const A_PASSWORD = /^(?:\u043f\u0430\u0440\u043e\u043b|pass|kennw|mot|mdp|contra|ha)/i
const A_TOKEN = /^\u0442\u043e\u043a\u0435\u043d|token|jeton/i
const typeOf = (name: string): SecretType => (A_TOKEN.test(name) ? 'TOKEN' : A_PASSWORD.test(name) ? 'PASSWORD' : 'SECRET')

/** A letter or a digit right before a name: it is the end of another word. German joins its words: `Datenbankpasswort`. */
const IN_A_WORD = /[\p{L}\p{M}\p{N}]$/u
const JOINS = /^(?:pass|kenn)w/i

// ---- where a name says something about a secret, not that one follows ----

/** The genitive of a Slavic name, which most often follows what is said of the secret: `the length of the password: 12`. */
const GENITIVE = new RegExp(
  `(?:\u043f\u0430\u0440\u043e\u043b(?:\u044f|\u0435\u0439|\u0456\u0432)|(?:\u0442\u043e\u043a\u0435\u043d|\u0441\u0435\u043a\u0440\u0435\u0442|\u043a\u043b\u044e\u0447)${RU_GENITIVE}(?:[ \\u00a0\\u202f_-].*)?|[\u044b\u0438]\u0445[ \\u00a0\\u202f_-].*|${pattern('has(?:\u0142a|e\u0142)')}|klucz(?:a|y)[ \\u00a0\\u202f_-].*|danych.*)$`,
  'i',
)
/**
 * The words a genitive may follow and still name the secret: the prepositions for, from, of, without, with, by, and
 * `value`; in Russian and Ukrainian, then in Polish.
 */
const BEFORE_GENITIVE = new RegExp(
  '^(?:\u0434\u043b\u044f|\u043e\u0442|\u0432\u0456\u0434|\u0438\u0437|\u0437|\u0441|\u0431\u0435\u0437|\u0434\u043e|\u0443|\u0438|\u0442\u0430|\u0456|' +
    '\u0437\u043d\u0430\u0447\u0435\u043d\u0438[\u0435\u044f\u044e]|\u0437\u043d\u0430\u0447\u0435\u043d\u043d\u044f|dla|do|od|bez|i|warto\u015b\u0107)$',
  'i',
)
/** An adjective between the two: `for the new password`. */
const GENITIVE_ADJECTIVE = /(?:\u043e\u0433\u043e|\u0435\u0433\u043e|\u044b\u0445|\u0438\u0445|ego|ych|ich)$/i
/** The adjective of a plural, which in Polish has the letters of the genitive: `new passwords: ...`. The nouns in `-nie`, `-cie` are none. */
const POLISH_PLURAL = /(?<!ni|ci)e$|^(?:ostatnie|poprzednie)$/i
const IS_HASLA = /^has/i
/** `of` right before a name in the other languages: `the length of the API key: 32`, `type de jeton: ...`. */
const OF = /(?:^|[^\p{L}\p{M}\p{N}])(?:of(?: the| an?| your| this)?|du|de(?: la| l['\u2019]| los| las)?|del|des|der|eine[rs]) ?$/iu
/** The word before it that means the secret itself: `the value of the API key: ...`. */
const VALUE_OF = /(?:^|[^\p{L}\p{M}])(?:value|wert|valeur|valor)$/iu
/** A name in the plural; one in `-s` but for the German genitive (`Passwortes`). The Polish `has\u0142a` is a genitive more often. */
const PLURAL = /^mots|(?:rtern?|daten|(?<!rte?)s)$|^\u043f\u0430\u0440\u043e\u043b(?:\u0438|\u0435\u0439|\u044f\u043c|\u044f\u043c\u0438|\u044f\u0445|\u0456|\u0456\u0432)$|^has(?:[\u0142l](?:ami|om|ach)|e[\u0142l])$/i
/**
 * The German `der` is `the` as well. It is `of the` before a plural, and behind what is said about a secret: its length, kind,
 * number, term, end, name, list, state, use.
 */
const DER = /(?:^|[^\p{L}\p{M}])der ?$/iu
const SAID_OF =
  /(?:l(?:\u00e4|a\u0308|ae)nge|typ|art|anzahl|zahl|format|dauer|frist|g(?:\u00fc|u\u0308|ue)ltigkeit|ablauf|ablaufdatum|name|bezeichnung|liste|status|gr(?:\u00f6|o\u0308|oe)(?:\u00df|ss)e|version|rotation|erneuerung|verwendung|nutzung|stelle|zeichen)$/iu

/** Whether the name `text.slice(start, end)` says that its own value follows. */
function isOwnName(text: string, start: number, name: string): boolean {
  // Longer than any of the patterns takes; the line is all that is asked about.
  const before = text.slice(Math.max(0, start - 80), start).split(/[\n\r]/).at(-1) ?? ''
  if (IN_A_WORD.test(before) && !JOINS.test(name)) return false
  if (GENITIVE.test(name)) {
    // What a comma or another mark ends is no part of the phrase the name stands in.
    const words = before.split(/[ \u00a0\u202f]+/)
    const mark = words.pop() ?? ''
    const last = /[\p{L}\p{M}]*$/u.exec(words.findLast((word) => !GENITIVE_ADJECTIVE.test(word)) ?? '')?.[0] ?? ''
    return mark !== '' || last === '' || BEFORE_GENITIVE.test(last) || (IS_HASLA.test(name) && POLISH_PLURAL.test(last))
  }
  const near = before.slice(-16)
  const of = OF.exec(near)
  if (of === null) return true
  const said = before.slice(0, before.length - near.length + of.index)
  return VALUE_OF.test(said) || (DER.test(near) && !PLURAL.test(name) && !SAID_OF.test(said))
}

// ---- what may stand between a name and its value ----

const WORD = '[\\p{L}\\p{N}][\\p{L}\\p{M}\\p{N}._@/-]{0,40}'
const GAP = '[ \\u00a0\\u202f]'
/** For, from, to, on, in, of and by: what the password is for stands behind them. */
const PREPOSITION = pattern(
  '(?:\u043e\u0442|\u0434\u043b\u044f|\u043a|\u043d\u0430|\u0432|\u0438\u0437|\u043f\u043e|\u0432\u0456\u0434|\u0434\u043e|\u0437|for|of|in|on|to|from|f\u00fcr|von|vom|zu|zum|zur|des|der|im|am|pour|de|du|sur|para|del|en|do|dla|na|w)',
)
/** A noun or an adjective of a Slavic language behind the name (`the password of the administrator`), or a Latin word: `root`, `GitHub`. */
const SLAVIC_WORD = pattern(
  '(?:[\\p{L}\\p{M}]{1,30}(?:\u0430|\u044f|\u044b|\u0438|\u0439|\u043e\u0433\u043e|\u0435\u0433\u043e|\u044b\u0445|\u0438\u0445|\u043e\u0432|\u0435\u0432|\u0443|\u0456|\u0457|\u0456\u0432|u|a|i|y|ego|ych|ej|\u00f3w)(?![\\p{L}\\p{M}\\p{N}])|(?:\u0431\u0434|\u0441\u0443\u0431\u0434|\u043b\u043a|\u0432\u043c|\u043e\u0441|\u043f\u043a)(?![\\p{L}\\p{M}\\p{N}])|[A-Za-z\\u00c0-\\u024f][A-Za-z0-9\\u00c0-\\u024f\\u0300-\\u036f._-]{1,30})',
)
/**
 * One word behind the name of a password in French, Spanish or German: `mot de passe root`, `contrase\u00f1a temporal`. Not one of
 * what is said about it, nor what one does with it: a German verb, `forgotten`.
 */
const ROMANCE_WORD =
  '(?!(?:l(?:\u00e4|a\u0308|ae)nge|longueur|longitud|format|formato|typ|type|tipo|taille|version|min|max|minimum|minimal|minimo|[\\p{L}\\p{M}]{2,28}(?:en|ern|iert)|oubli\\p{L}\\p{M}?|olvidada)(?![\\p{L}\\p{M}]))[\\p{L}][\\p{L}\\p{M}\\p{N}._-]{1,30}'
const tail = (more: string): RegExp =>
  new RegExp(
    `(?:(?:_[\\p{L}\\p{N}]{1,30}){1,3}|${GAP}?[#\u2116]?\\d{1,3}(?![\\p{L}\\p{N}]))?` +
      `(?:${GAP}(?:(?:${PREPOSITION}${GAP}|d['\u2019])${WORD}(?:${GAP}${WORD}){0,3}${more}))?` +
      `(?:${GAP}?\\([^()\\n]{0,60}\\))?`,
    'iuy',
  )
/** The rest of a name: `Password (prod)`, `API key for staging`, `DB_PASSWORT_2`. */
const TAIL = tail('')
const SLAVIC_TAIL = tail(`|${SLAVIC_WORD}(?:${GAP}${SLAVIC_WORD}){0,2}`)
const ROMANCE_TAIL = tail(`|${ROMANCE_WORD}`)
const IS_SLAVIC = /[\u0400-\u052f]|^(?:has|ha\u015b|klucz|tajn|dan)/i
const IS_ROMANCE = /^(?:mot|mdp|contra|passw|kennw)/i
/** The end of a name in capitals or with `_` that tells something of the secret: `MDP_LENGTH`, `credentials_id`. */
const ABOUT =
  /_(?:ids?|file|path|dir|url|uri|host|name|label|hint|type|length|len|size|count|min|max|format|version|ttl|expiry|expires|expires_at|expiration|rules?|policy|source|provider|scopes?|status|state)$/i
/** What the detectors would not read a name behind: a mark of Markdown, one that joins it to the word before (`--passwort=`, `WLAN-Passwort`). */
const MARK_BEFORE_NAME = /(?:\*{1,3}|[`.-]{1,2})$/
/** The number of an item of a list and the first words of a name (`New password`), behind the start of a line or a quote (1). */
const WORDS_BEFORE_NAME = /(^(?:[ \t]{0,8}\d{1,7}[\t\u2192])?[ \t>#+*-]{0,64}|["'])(?:\d{1,3}[.)][ \t]{1,4})?(?:\*{1,3}|`)?(?:[\p{L}\p{M}]{1,30}[ \u00a0-]){0,3}$/u
/** What closes a name, and the separator (3): a quote, escaped too (1), or a mark of Markdown (2). */
const AFTER_NAME = /(?:(\\{0,15}["'])|(\*{1,3}|__|[`\u00bb\u201d\u2019]))?[ \t\u00a0\u202f]{0,64}(:=|[:=](?!=))/y
/** What stands before a value and is no part of it: spaces, the `**` that closes a name in bold, an opening quotation mark. */
const BEFORE_VALUE = /(?:\*{2,3}|__)?[ \t\u00a0\u202f]{0,64}(?:\*{2,3}(?=[^\s*])|[`\u00ab\u201c\u201e\u2018](?=[^\s`]))?/y

const readAt = (text: string, sticky: RegExp, at: number): RegExpExecArray | null => {
  sticky.lastIndex = at
  return sticky.exec(text)
}

/** A name in a text, with the rest of it: `text.slice(start, end)`. */
export interface Name {
  start: number
  end: number
  type: SecretType
  /** From how many digits on a value of digits alone is a secret (digitsAfter). */
  digits: number
}

/** Digits alone behind any name, and the shortest value of all. */
const LONG_NUMBER = 16
const SHORTEST = 4
/**
 * Digits alone are a password right after the name of one, six of them and more when other words stand between
 * (`Password for the server: ...`); after a plural with such words they are a count, as they are after the name of a key or a token.
 */
const digitsAfter = (name: string, rest: string): number => (typeOf(name) !== 'PASSWORD' ? LONG_NUMBER : rest === '' ? SHORTEST : PLURAL.test(name) ? LONG_NUMBER : 6)

/** A soft hyphen, which a page or a document may have inside a word and nobody sees. */
const SOFT_HYPHEN = '\u00ad'

/** The names in `text`, each from its first word to the end of its last one. */
export function* namesIn(text: string): Generator<Name> {
  if (!text.includes(SOFT_HYPHEN)) return yield* namesOf(text)
  /** Where each character of the text without them stands in `text`. */
  const at: number[] = []
  for (let i = 0; i < text.length; i++) if (text[i] !== SOFT_HYPHEN) at.push(i)
  for (const name of namesOf(text.replaceAll(SOFT_HYPHEN, ''))) yield { ...name, start: at[name.start] ?? 0, end: (at[name.end - 1] ?? 0) + 1 }
}

function* namesOf(text: string): Generator<Name> {
  for (const match of text.matchAll(NAME)) {
    const [name] = match
    const start = match.index
    const nameEnd = start + name.length
    if (!isOwnName(text, start, name)) continue
    const rest = readAt(text, IS_SLAVIC.test(name) ? SLAVIC_TAIL : IS_ROMANCE.test(name) ? ROMANCE_TAIL : TAIL, nameEnd)?.[0] ?? ''
    if (ABOUT.test(rest)) continue
    const compound = JOINS.test(name) ? (/[\p{L}\p{M}\p{N}]{1,64}$/u.exec(text.slice(Math.max(0, start - 64), start))?.[0].length ?? 0) : 0
    yield { start: start - compound, end: nameEnd + rest.length, type: typeOf(name), digits: digitsAfter(name, rest) }
  }
}

/** The word of the detectors for a name that is one of a secret as a whole, or ends with one: the name of a field or a column. */
export function secretNameOf(name: string): 'password' | 'token' | 'secret' | null {
  const plain = name.replace(/[\s:*"'`]{1,16}$/u, '')
  for (const { end, type } of namesIn(plain)) if (end === plain.length) return type === 'PASSWORD' ? 'password' : type === 'TOKEN' ? 'token' : 'secret'
  return null
}

// ---- whether a value looks like a secret ----

/** Marks around a value that are none of it: of a sentence, a quotation, Markdown. */
const AROUND = /^[\s"'`\u00ab\u201c\u201e\u2018*([{<]+|[\s"'`\u00bb\u201d\u201c\u2019*)\]}>.,:;!?\u2026]{1,16}$/gu
/** The same but for brackets, which may be of the value. */
const MARKS_AROUND = /^[\s"'`*]+|[\s"'`*.,:;!?\u2026]{1,16}$/g
/** Names of services and formats with a digit or a capital inside: `Passwort: 1Password`. A closed list. */
const SERVICE = /^(?:1password|auth0|oauth|web3|k8s|e2e|i18n|md5|ipv[46]|http2|bitwarden|(?:git|you|open|last|kee)(?:hub|lab|tube|ai|id|pass|passxc)|linkedin|icloud|postgresql|mysql|macos|javascript|typescript)$/i
/** A key of an issue; a password in small letters may look like one. */
const ISSUE = /^[A-Z][A-Z0-9]{1,9}-\d{1,6}$/
/**
 * A date, a time, a number with a word joined to it, the number of an issue, a verb of a format (`%1$s`), a curve, a licence
 * (`Apache-2.0`).
 */
const TEXT_WITH_DIGIT =
  /^(?:\d{1,4}[./-]\d{1,2}[./-]\d{1,4}(?:T[\d:.Z+-]{1,24})?|\d{1,3}-\p{L}{2,}|(?:PR)?#\d+|%\d{1,2}\$[a-z]|(?:secp|prime)\d{3}[krv]1|(?:apache|[al]?gpl|mpl|epl|eupl|cddl|artistic|osl|bsl|afl)-\d\.\d)$/iu
/** The parts of a class of characters that have letters or digits: a range, `\d`, `{8,64}`. */
const PART_OF_CLASS = /[a-z][-\u2013][a-z]|\d[-\u2013]\d|\\[dws]|\{\d{1,4}(?:,\d{0,4})?/gi
/** Whether `value` is made of them and of marks alone: `[a-z0-9]{8,}`, `A-Za-z0-9+/=`. A key may hold `0-9` by chance. */
const isClassOfCharacters = (value: string): boolean => /a[-\u2013]z|0[-\u2013]9/i.test(value) && !/[\p{L}\p{N}]/u.test(value.replace(PART_OF_CLASS, ''))
/** An amount with its unit, or two or three of them: `8-64` with a dash, `200k` and an arrow before `50k`, `12k/3k`; tys, mln, mlrd in Russian. */
const UNIT = '(?:ms|min|sec|h|[smdkbx%]|[kmgt]i?b|\u043a|\u0442\u044b\u0441|\u043c\u043b\u043d|\u043c\u043b\u0440\u0434)?\\.?'
const ONE_AMOUNT = `[~<>=+\u2248\u2264\u2265\u00b1\u2212-]{0,2}\\d{1,5}(?:[.,]\\d{1,3})?${UNIT}`
const AMOUNTS = new RegExp(`^${ONE_AMOUNT}(?:(?:[-/:\u2013\u2014\u2212\u2192\u00d7]|->|\\.{2,3}|\u2026)${ONE_AMOUNT}){0,2}$`, 'iu')
const ADDRESS = /^(?:[a-z][a-z0-9+.-]{0,31}:\/\/|(?:\.{1,2}|~)[/\\]|\/[a-z0-9._-]+\/[a-z0-9._/-]*$)|^[\p{L}._+-]+@[\p{L}.-]+\.\p{L}{2,}$/iu
/** What starts with a slash and is no path (two folders that are words): Base64, long, with letters of both cases and one right behind a digit. */
const BASE64 = /^(?!(?:\/[A-Z]?[a-z]{2,}){2}\/)(?=[^]*[a-z])(?=[^]*[A-Z])(?=[^]*\d[A-Za-z])[A-Za-z0-9/+]{32,}$/
/** The number of a line, and of a column, behind the name of a file: `src/auth/token.ts:42`. */
const LINE_IN_FILE = /(?::\d{1,6}){1,2}(?:-\d{1,6})?$|#L\d{1,6}(?:-L?\d{1,6})?$/
/** Keys pressed together: `Ctrl+V`, `Alt+Shift+S`, `Strg-F5`. */
const KEYS =
  /^(?:(?:ctrl|control|strg|cmd|command|alt|altgr|option|opt|shift|umschalt|meta|super|win|fn)[+-]){1,4}(?:[\p{L}\p{N}]|f\d{1,2}|enter|return|tab|space|esc|escape|del|delete|backspace|insert|home|end|up|down|left|right|pageup|pagedown|click)$/iu
/** A name of a variable: `OPENAI_KEY_2`. */
const VARIABLE = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/
/** `{min:8}`, `[8,64]`, `args[1]`. */
const MAP_OR_INDEX = /^(?:\{.*\}|\[.*\]|[A-Za-z_.]+\[\d{1,4}\])$/
/** A path of code, also `z.string().min(8)`: `form2.password`. */
const DOTTED = /^[A-Za-z_$][\w$]*(?:\(\))?(?:\.[A-Za-z_$][\w$]*(?:\([\w ,=]{0,64}\))?)+$/
/** Whether `value` is a type, a call or a path of code though it has a digit. */
const isCode = (value: string): boolean =>
  TYPE_WITH_DIGIT.test(value) ||
  TYPE_OR_NUMBER.test(value) ||
  MAP_OR_INDEX.test(value) ||
  isCallWithNumbers(value) ||
  (DOTTED.test(value) && (PATH_OF_CODE.test(value) || isPathOfCode(value)))
/** What joins the words of an ordinary text or of code: `read-only`, `config.password`, `and/or`, `string|null`, `name=value`. */
const JOINED = /[-_/.'\u2019,:;|=<>()[\]{}\\]+/

/**
 * Whether the letters of `word` are mixed as no name of code mixes them: `qWeRtYui`, `AbCdEfGhIj`, not `accessToken`, `iPhone`,
 * `OpenAI`, `kEnumerableProperty` or `getUserPassphraseFromInput`.
 */
function isWild(word: string): boolean {
  if (!MIXED_CASE.test(word)) return false
  const parts = word.split(/(?<=\p{Ll})(?=\p{Lu})/u)
  const isPrefix = parts.length === 2 || parts.slice(1).every((part) => part.length > 3)
  return (parts.length > 4 && word.length < 3 * parts.length) || parts.some((part, at) => part.length < 2 && !(at === 0 && isPrefix))
}

/**
 * Whether `value`, what stands after one of these names, looks like a secret: it has a digit, a mark inside a word or letters
 * mixed as in no name of code (isWild), and is not one of the texts that have them too - an amount, a date, a version, a path, an
 * address, keys pressed together, a name of code. An ordinary word, also two joined by a hyphen, is none. Digits alone are one
 * from `digits` on; the cell of a column has no words between it and the name.
 */
export function looksLikeSecret(value: string, type: ValueType, digits = type === 'PASSWORD' ? SHORTEST : LONG_NUMBER): boolean {
  // The start of a long value says it all, and a pattern over it would take quadratic time. A placeholder in it says nothing.
  const read = value.slice(0, 512).replace(PLACEHOLDER, '').replace(AROUND, '')
  const isPassword = type === 'PASSWORD'
  if (read.length < SHORTEST || SERVICE.test(read) || KEYS.test(read) || (ADDRESS.test(read) && !BASE64.test(read))) return false
  if (/^\d+$/.test(read)) return read.length >= digits
  if (/\d/.test(read)) {
    if (AMOUNT.test(read) || AMOUNTS.test(read) || TEXT_WITH_DIGIT.test(read) || isClassOfCharacters(read) || ISSUE.test(read)) return false
    // Its own closing bracket tells a call or a type from a password.
    if (value.length <= 512 && isCode(value.replace(MARKS_AROUND, ''))) return false
    // No name of a file has an address in it, and a password may end with one.
    const file = read.replace(LINE_IN_FILE, '')
    if (!read.includes('@') && (FILE_OR_VERSION_OR_TIME.test(file) || FILE_NAME.test(file))) return false
    return !(VARIABLE.test(read) && read.split('_').some(isNameOfSecret))
  }
  const words = read.split(JOINED).filter((word) => word !== '')
  if (words.some(isWild)) return true
  // `correct-horse-battery-staple`: a sentence joins no four words.
  if (words.length > 3 && isPassword && /^[\p{L}\p{M}]+(?:([-_.])[\p{L}\p{M}]+)(?:\1[\p{L}\p{M}]+)+$/u.test(read)) return true
  return /[\p{L}\p{M}][^\p{L}\p{M}\s]*[#!@$%^*~?&+\u00a7][^\s]*[\p{L}\p{M}]/u.test(read) && !read.split(/[&+]/).some((word) => isNameOfSecret(word) || secretNameOf(word) !== null)
}

// ---- the pairs ----

/** What the detectors know as the name of such a secret. */
const KNOWN: Readonly<Record<SecretType, string>> = { PASSWORD: '_pwd', TOKEN: 'token', SECRET: 'secret' }
/** A name of `length` characters they know: letters and KNOWN, or that of a password, whose end `mdp` is long enough for. */
const written = (type: SecretType, length: number): string => {
  const known = length < KNOWN[type].length ? KNOWN.PASSWORD : KNOWN[type]
  return 'x'.repeat(Math.max(0, length - known.length)) + known.slice(-length)
}

/** An anchor and a type of YAML before a value, and the head of a block, whose value stands on the next line. */
const TAGS = String.raw`(?:(?:&[\w.-]{1,64}|!!?\w{1,32})[ \t]+){0,2}`
const BLOCK_HEAD = String.raw`[|>][0-9+-]{0,2}[ \t]*(?:#[^\n]*)?\r?\n(?:[ \t]{0,8}\d{1,7}[\t\u2192])?[ \t>#+*-]*`
/** What may stand between the start of a value and a find in it: those, a type of code (`: string = `), a quote. */
const BEFORE_FIND = new RegExp(String.raw`^${TAGS}(?:${BLOCK_HEAD})?${TAGS}(?:[A-Za-z][\w.<>[\]| ]{0,80}=[ \t]*)?\\{0,15}["']?$`)
/** A word the detectors take for one of code, and that is a password after one of these names: `qWeRtYui`, `qWeRtYui!`. */
const LETTERS = /[\p{L}\p{M}]{4,256}!{0,4}(?=[\s,;.)\]}*\u00bb\u201d`]|$)/uy
/** What ends the sentence, the quotation or the bold text a value without quotes stands in. */
const CLOSING = '.,:;*\u2026\u00bb\u201d\u201c\u2019'

/** Where what is written over with the name at `at` begins, not before `from`, and whether its first words do there. */
function startOver(text: string, at: number, from: number): [number, boolean] {
  const windowStart = Math.max(from, at - 200)
  const window = text.slice(windowStart, at)
  const lineStart = window.lastIndexOf('\n') + 1
  // The window may start in the middle of a longer line.
  const line = (lineStart === 0 && windowStart > 0 ? '.' : '') + window.slice(lineStart)
  const words = WORDS_BEFORE_NAME.exec(line)
  const length = words === null ? 0 : words[0].length - (words[1] ?? '').length
  return length > 0 ? [at - length, true] : [at - (MARK_BEFORE_NAME.exec(window)?.[0].length ?? 0), false]
}

/** Where a run of lines around names starts in the text the detectors read (`at`), and in the text itself (`from`). */
interface Run {
  at: number
  from: number
}

/**
 * The values of the pairs of `text` whose names are of the list: `read` finds the secrets of a text, each a value of a pair
 * with a name it knows. `names`: those of the text (namesIn). Every line is read once, however many of them it has.
 */
export function findNamed(text: string, names: readonly Name[], read: (text: string) => Found[]): Found[] {
  const runs: Run[] = []
  const pairs: { name: Name; valueAt: number }[] = []
  const parts: string[] = []
  let length = 0
  /** Where the lines that are written so far end in `text`, and how far they were copied. */
  let runEnd = -1
  /** The end of the line of the last name. */
  let nameLineEnd = -1
  let copied = 0
  const put = (part: string): void => {
    parts.push(part)
    length += part.length
  }
  const lineEnd = (at: number): number => {
    const end = text.indexOf('\n', at)
    return end === -1 ? text.length : end
  }
  for (const name of names) {
    if (name.start < copied) continue
    const after = readAt(text, AFTER_NAME, name.end)
    if (after === null) continue
    const [closed, quote, , separator = ''] = after
    const separatorAt = name.end + closed.length
    const valueAt = separatorAt + (readAt(text, BEFORE_VALUE, separatorAt)?.[0].length ?? 0)
    if (name.start >= runEnd) {
      put(text.slice(copied, Math.max(copied, runEnd)))
      // With the line before and the one after, by which the detectors tell code: a bracket stands there.
      const lineStart = text.lastIndexOf('\n', name.start - 1) + 1
      const from = Math.max(runEnd, lineStart < 2 ? 0 : text.lastIndexOf('\n', lineStart - 2) + 1, 0)
      put('\n')
      runs.push({ at: length, from })
      copied = from
    }
    if (separatorAt > nameLineEnd) {
      nameLineEnd = lineEnd(separatorAt)
      runEnd = nameLineEnd === text.length ? nameLineEnd : lineEnd(nameLineEnd + 1)
    }

    const [start, isFirst] = startOver(text, name.start, copied)
    put(text.slice(copied, start))
    const own = text.slice(name.start, name.end)
    // The first words become a part of the name, so that its indent stays.
    const word = isFirst ? written(name.type, name.end - start) : ' '.repeat(name.start - start) + written(name.type, own.length)
    put(own === own.toUpperCase() ? word.toUpperCase() : word)
    // The quote that closes the name stays when it opens right before it: `"Test password": ` is read as `Test password : `.
    const keeps = quote !== undefined && text.endsWith(quote, start)
    const spaces = closed.length - separator.length - (keeps ? quote.length : 0)
    put((keeps ? quote : '') + ' '.repeat(spaces) + separator + ' '.repeat(valueAt - separatorAt))
    copied = valueAt
    // A number of JSON is more often a count than a password: `"mdp": 4169`.
    const isNumber = quote !== undefined && /\d/.test(text[valueAt] ?? '')
    pairs.push({ name: isNumber ? { ...name, digits: Math.max(name.digits, 6) } : name, valueAt })
  }
  if (pairs.length === 0) return []
  put(text.slice(copied, runEnd))
  return valuesOf(text, pairs, inText(runs, read(parts.join(''))))
}

/** `finds` in the lines the detectors read, where they stand in the text itself. */
function inText(runs: readonly Run[], finds: readonly Found[]): Found[] {
  let run = 0
  return finds.map((find) => {
    while (run + 1 < runs.length && (runs[run + 1]?.at ?? 0) <= find.start) run++
    const by = (runs[run]?.from ?? 0) - (runs[run]?.at ?? 0)
    return { ...find, start: find.start + by, end: find.end + by }
  })
}

/** Those of `finds` that are the value of one of `pairs` and look like a secret; both are in the order of `text`. */
function valuesOf(text: string, pairs: readonly { name: Name; valueAt: number }[], finds: readonly Found[]): Found[] {
  const values: Found[] = []
  let next = 0
  for (const { name, valueAt } of pairs) {
    while (next < finds.length && (finds[next]?.end ?? 0) <= valueAt) next++
    const own = valueAfter(text, name, valueAt, finds, next)
    const word = readAt(text, LETTERS, valueAt)?.[0] ?? ''
    // With such a word at the start of the value, a find behind it is of the next pair: a password of letters, then `TOKEN=...`.
    if (own?.[0]?.start !== valueAt && looksLikeSecret(word, name.type, name.digits)) values.push({ start: valueAt, end: valueAt + word.length, type: name.type })
    else if (own !== null) values.push(...own.map((find) => ({ ...find, type: name.type })))
  }
  return values
}

/** The find that is the value at `valueAt`, from `finds[from]` on, in the pieces it was found in: up to its first mark, and the rest. */
function valueAfter(text: string, name: Name, valueAt: number, finds: readonly Found[], from: number): Found[] | null {
  for (let at = from; ; ) {
    const first = finds[at]
    if (first === undefined || first.start - valueAt > 256 || !BEFORE_FIND.test(text.slice(valueAt, first.start))) return null
    const own = [first]
    let last = first
    for (at++; finds[at]?.start === last.end; at++) own.push((last = finds[at] as Found))
    // The type of a block of YAML is taken for a value, which stands on the next line.
    if (!looksLikeSecret(text.slice(first.start, last.end), name.type, name.digits)) continue
    let end = last.end
    if (!/["'\\]/.test(text[end] ?? '')) while (end > last.start + 1 && CLOSING.includes(text[end - 1] ?? '')) end--
    return [...own.slice(0, -1), { ...last, end }]
  }
}
