// Which values are only words (worfy-polish ticket 512): a word of code, a word secrets are called by, and a plain word that
// may be a password but must not vanish from a whole conversation. The detectors (detectors.ts) leave the first two alone; a
// plain word is hidden where a detector finds it and is not looked for in the other texts of the Session (HistoryMasker,
// src/main/agent/session/masking.ts), unless a person hid it. No DOM, no Node API, no import: each module of Masking may use it.

/** Words that stand where a secret would, in examples, types and empty settings. */
export const NOT_A_SECRET = /^(?:null|none|nil|undefined|true|false|string|number|boolean|bool|any|unknown|object|str|int|bytes|required|optional|x{3,}|\*+|\.+)$/i

// The Russian words are written as escapes: code is ASCII (scripts/check-cyrillic.mjs).
const RU_NAMES = [
  // parol, with its cases
  '\\u043f\\u0430\\u0440\\u043e\\u043b(?:\\u044c|\\u044f|\\u044e|\\u0435\\u043c|\\u0435|\\u0438|\\u0435\\u0439|\\u044f\\u043c|\\u044f\\u043c\\u0438|\\u044f\\u0445)',
  // token, sekret
  '(?:\\u0442\\u043e\\u043a\\u0435\\u043d|\\u0441\\u0435\\u043a\\u0440\\u0435\\u0442)(?:\\u0430|\\u0443|\\u043e\\u043c|\\u0435|\\u044b|\\u043e\\u0432|\\u0430\\u043c|\\u0430\\u043c\\u0438|\\u0430\\u0445)?',
  // klyuch
  '\\u043a\\u043b\\u044e\\u0447(?:\\u0430|\\u0443|\\u043e\\u043c|\\u0435|\\u0438|\\u0435\\u0439|\\u0430\\u043c|\\u0430\\u043c\\u0438|\\u0430\\u0445)?',
].join('|')
/** Words secrets themselves are called by, and stand-ins for one: `GH_TOKEN=invalid`, `redis://:password@host`. */
const NAME_OF_SECRET = new RegExp(
  `^(?:access|refresh|clients?|secrets?|tokens?|passwords?|passwd|pwd|pass|passphrases?|passcodes?|credentials?|creds|keys?|api[-_]?keys?|words?|values?|invalid|tests?|dummy|fake|examples?|placeholders?|change[-_]?me|redacted|${RU_NAMES})$`,
  'i',
)

/** Whether `value` is a word secrets are called by: no value of one, in any letter case, whatever detector reads it. */
export const isNameOfSecret = (value: string): boolean => NAME_OF_SECRET.test(value)

/** A secret of letters this long is looked for, though it may read as words: few words of a text are. */
export const MIN_LETTERS = 16
/** A capital after the first character, with a small letter somewhere: `qWeRtYui`, not `Password` or `PASSWORD`. */
export const MIXED_CASE = /^(?=.*\p{Ll}).+[\p{Lu}\p{Lt}]/u
const LETTERS_ONLY = /^[\p{L}\p{M}]+$/u

/**
 * Whether `value` is a name of code for a secret: `access_token`, `clientSecret`, `access-token`. Each of its words is one secrets
 * are called by: with any other word in it, it may be a password (`summer_pass`, `HUNTER_KEY`).
 */
function isNameInCode(value: string): boolean {
  if (value.length > 64) return false
  const words = value.split(/[-_]|(?<=\p{Ll})(?=\p{Lu})/u)
  return words.length > 1 && words.every(isNameOfSecret)
}

/**
 * Whether `value` reads as a word of an ordinary text: letters alone, fewer than MIN_LETTERS, with no capital in the middle
 * (`sunshine`, `Welcome`), or the name of a secret itself. It may be a password all the same.
 */
export function isPlainWord(value: string): boolean {
  return (value.length < MIN_LETTERS && LETTERS_ONLY.test(value) && !MIXED_CASE.test(value)) || isNameOfSecret(value) || isNameInCode(value)
}

/** A mark of the sentence that may follow inline code; a straight quote ends a value before it. */
export const MARK_AFTER_CODE = String.raw`[.,:;!?*)\]|}>/\u2026\u2019\u201d\u00bb\u2013\u2014-]`
/**
 * What a detector takes into a value after it: the end of inline code with the marks behind it, or the marks that close
 * a sentence or a bracket. Bounded, so that the search is linear.
 */
const CLOSING_MARKS = new RegExp(`(?:\`${MARK_AFTER_CODE}{0,8}|[\`.,:;)\\]}>\\u2026\\u201d\\u00bb]{1,8})$`, 'u')

export const withoutClosingMarks = (value: string): string => value.replace(CLOSING_MARKS, '')

// ---- texts that have a digit and are no secret ----

/** A path of a file, a version (`v2.1.0`), a time of ISO 8601. */
export const FILE_OR_VERSION_OR_TIME = /\/[^/]*\.[a-z]{1,4}$|^v\d{1,3}(?:\.\d{1,4}){1,3}$|^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,9})?)?(?:Z|[+-]\d\d:?\d\d)?$/
/** `id_ed25519.pem`, `suite1.test.ts`. */
export const FILE_NAME = /\.(?:pem|p8|key|crt|cer|p12|pfx|jks|gpg|asc|env|txt|json|ya?ml|toml|ini|conf|xml|html|md|log|csv|lock|sh|py|rb|go|rs|java|cjs|m?[jt]sx?)$/
/**
 * `4096`, `45.2k`, `~1.2M`, `98.5%`, `10:30`, `2026-12-25`: an amount, a share, a time, in a string of code too (`45.2k'],`);
 * a longer number may be a password.
 */
export const AMOUNT = /^[~<>=+\u2248-]{0,2}\d{1,5}(?:[.,:/x-]\d{1,5})*(?:ms|min|sec|h|[smdkbx%]|[kmg]b?)?["'\])},;*]*$/i
/** What a text says a value is, with a digit in its name: a type, a hash, an encoding. A closed list: a password looks the same. */
export const TYPE_WITH_DIGIT =
  /^(?:(?:u?int(?:8|16|32|64|128|256)|[iu]128)(?:\[\])?|float(?:16|32|64)|bytes(?:16|32|64)|(?:hmac-?)?sha-?(?:1|256|384|512)|[hrep]s(?:256|384|512)|aes-?(?:128|256)(?:-?gcm)?|base(?:32|58|64|64url)|utf-?(?:8|16)|oauth-?[12](?:\.0)?|uuidv?[1-7]|ed25519|x\.?509|argon2(?:id?)?|pbkdf2)$/i

/** The last word of a key of an i18n file (`auth.step2.title`), or the first of a path a compiler wrote (`messages_1.Messages.X`). */
export const PATH_OF_CODE = /\.(?:title|label|hint|text|message|placeholder|description|error)$|^[a-z]{3,}_\d\./
/** Whether a small letter follows a digit in `value`, as in `Tr0u` and not in `form2` or `oauth2Token`; a few words of code have one. */
export const hasBrokenWord = (value: string): boolean => /[0-9][a-z]/.test(value.replace(/\b(?:k8s|i18n|l10n|a11y|e2e)\b/g, ''))

/** The words paths of code are made of: `creds2.value`, `api.TokenV2`. */
const CODE_WORDS = new Set(
  (
    'args auth body client code config context cookie cookies cred credential credentials creds ctx data env form header headers input key keys model models oauth opts options params ' +
    'password passwords payload props req request res response result schema secret secrets session settings state token tokens type types user value values'
  ).split(' '),
)

/** Whether the path `value`, which stands beside other text and not on a line of its own, is one of code: its words are. */
export const isPathOfCode = (value: string): boolean =>
  !hasBrokenWord(value) && value.split(/[._$0-9]+|(?<=[a-z])(?=[A-Z])/).some((word) => CODE_WORDS.has(word.toLowerCase()))

/** `z.string().min(8)`, `varchar(64)`: a call of a word, with no digits but whole numbers and those in quotes. */
export const isCallWithNumbers = (value: string): boolean =>
  /^[A-Za-z_][\w.]*\(.*\)$/.test(value) && /[A-Za-z]{4}/.test(value) && !/[0-9]/.test(value.replace(/(["'`])[^"'`]*\1|\b\d{1,4}\b/g, ''))

/** A type of code with a digit in it: `u8[32]`, `list[Token2]`, `Buffer|Uint8Array`; and a number with its thousands apart: `12,345`. */
export const TYPE_OR_NUMBER =
  /^(?:(?:[iuf]\d{1,3}|u?int\d{1,3}|bytes?\d{0,2})\[\d{1,4}\]|(?:list|set|dict|tuple|optional|union|sequence|type)\[[\w.,[\]]*\]|(?:\w+\|)+(?:string|number|null|undefined|str|bytes|none|buffer|uint8array)|\d{1,3}(?:[.,]\d{3})+)$/i

// ---- a value in another spelling ----

/** `letter` in each Unicode form, as alternatives: composed (NFC), taken apart (NFD, as macOS writes the names of files) and between the two. */
function formsOf(letter: string): string {
  const parts = [...letter.normalize('NFD')]
  if (parts.length === 1) return letter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return `(?:${[letter, ...parts.map((_, at) => parts.slice(0, at).join('').normalize('NFC') + parts.slice(at).join(''))].join('|')})`
}

/**
 * `value` as a pattern (flag `u`) in pieces, one for each character: a letter with an accent in any Unicode form, any spaces for
 * the spaces between its words. A person types a client's name in one form, and the name of a file has it in the other.
 */
export const spellingPattern = (value: string): string[] =>
  value
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .flatMap((word, at) => [...(at > 0 ? ['\\s+'] : []), ...[...word.normalize('NFC')].map(formsOf)])
