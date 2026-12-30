// What `env` runs (worfy-polish ticket 614), for the guards that judge a command by the program it starts: the guard of a
// Product Session and of a scheduled run (product-guard.ts) and auto-approval (auto-approve/policy.ts). The guard hook of the
// Harness has the same function (harness/hooks/guard.mjs, pastEnv); test/env-commands.ts is the list all of them pass.

/** The long options of GNU env, and those of them that take the next word as their value; macOS's env has short ones alone. */
const LONG_OPTIONS = ['argv0', 'block-signal', 'chdir', 'debug', 'default-signal', 'help', 'ignore-environment', 'ignore-signal', 'list-signal-handling', 'null', 'split-string', 'unset', 'version']
const LONG_VALUED = ['argv0', 'chdir', 'split-string', 'unset']
/** What a backslash and a letter stand for in a text of -S; `\_` is a space, which parts two words outside quotes. */
const ESCAPES: ReadonlyMap<string, string> = new Map([['f', '\f'], ['n', '\n'], ['r', '\r'], ['t', '\t'], ['v', '\v'], ['_', ' '], ...[...'#$"\'\\'].map((each): [string, string] => [each, each])])

/** A word the shell or env puts in: nobody knows whether it is an assignment (`env $(cat .env) npm start`). */
const isPutIn = (word: string): boolean => word !== '' && /^(?:\$\{?\w+\}?|\$\(.*\)|`.*`)?$/s.test(word.replaceAll('\0', ''))

/**
 * The command that `env` with `words` after it runs, as its words; [] when it runs none; null when that cannot be told: an
 * option no env known here has, or a text of -S that env refuses. Options come first (short ones in a cluster, a long one
 * by its beginning too), then each word with a `=` is an assignment, whatever its name. -S gives a text that env splits into
 * words and reads as its own. A word that is put in (isPutIn; `\0` stands for text nobody knows) is passed as an assignment.
 */
export function pastEnv(words: readonly string[]): string[] | null {
  // The words still to read, the next one last: a text of -S is put back in linear time.
  const left = [...words].reverse()
  for (let word = left.at(-1); word?.startsWith('-') === true; word = left.at(-1)) {
    left.pop()
    if (word === '--') break
    let text: string | null = null
    if (word.startsWith('--')) {
      const [given = '', value] = word.slice(2).split(/=(.*)/s)
      const names = LONG_OPTIONS.filter((each) => each.startsWith(given))
      if (names.length !== 1) return null
      const taken = value ?? (LONG_VALUED.includes(names[0] ?? '') ? left.pop() ?? '' : '')
      if (names[0] === 'split-string') text = taken
    } else {
      const [, valued = '', rest = ''] = /^-[0iv]*([aCPSu]?)(.*)$/s.exec(word) ?? []
      if (valued === '' && rest !== '') return null
      const taken = valued !== '' && rest === '' ? left.pop() ?? '' : rest
      if (valued === 'S') text = taken
    }
    if (text === null) continue
    const split = splitText(text)
    if (split === null) return null
    for (const each of split.reverse()) left.push(each)
  }
  for (let word = left.at(-1); word !== undefined && (word.includes('=') || isPutIn(word)); word = left.at(-1)) left.pop()
  return left.reverse()
}

/** The words of a text given to -S, by env's rules, not the shell's (`;` is a letter); null for a text env refuses. `${NAME}` stays as written. */
function splitText(text: string): string[] | null {
  const words: string[] = []
  let word = ''
  /** Whether a word has begun: `''` is one with nothing in it. */
  let open = false
  let quote = ''
  const end = (): void => {
    if (open) words.push(word)
    word = ''
    open = false
  }
  for (let i = 0; i < text.length; i++) {
    let c = text[i] ?? ''
    if (c === '\\' && (quote !== "'" || /['\\]/.test(text[i + 1] ?? ''))) {
      const escaped = text[++i] ?? ''
      if (escaped === 'c' && quote === '') break
      if (escaped === '_' && quote === '') {
        end()
        continue
      }
      const known = ESCAPES.get(escaped)
      if (known === undefined) return null
      c = known
    } else if (quote !== '' ? c === quote : c === '"' || c === "'") {
      quote = quote === '' ? c : ''
      open = true
      continue
    } else if (quote === '' && /\s/.test(c)) {
      end()
      continue
    } else if (quote === '' && c === '#' && !open) break
    word += c
    open = true
  }
  if (quote !== '') return null
  end()
  return words
}
