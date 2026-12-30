// What `env` runs (worfy-polish ticket 614), for the guards that judge a command by the program it starts: the guard of a
// Product Session and of a scheduled run (product-guard.ts) and auto-approval (auto-approve/policy.ts). The guard hook of the
// Harness has the same functions (harness/hooks/guard.mjs, pastEnv); test/env-commands.ts is the list all of them pass.

/** The long options of GNU env, and those of them that take the next word as their value; macOS's env has short ones alone. */
const LONG_OPTIONS = ['argv0', 'block-signal', 'chdir', 'debug', 'default-signal', 'help', 'ignore-environment', 'ignore-signal', 'list-signal-handling', 'null', 'split-string', 'unset', 'version']
const LONG_VALUED = ['argv0', 'chdir', 'split-string', 'unset']
/** What a backslash and a letter stand for in a text of -S; `\_` is a space, which parts two words outside quotes. */
const ESCAPES: ReadonlyMap<string, string> = new Map([['f', '\f'], ['n', '\n'], ['r', '\r'], ['t', '\t'], ['v', '\v'], ['_', ' '], ...[...'#$"\'\\'].map((each): [string, string] => [each, each])])

/**
 * Whether a word is made only of what the shell or env puts in (`$A$B`, `"${ENVS[@]}"`, `$(cat .env)`): it may be
 * assignments and options (`env $(cat .env) npm start`). `\0` stands for text nobody knows.
 */
function isPutIn(word: string): boolean {
  const rest = word.replace(/\0/g, '').replace(/\$(?:\w+|[@*]|\{[^{}]*\})/g, '')
  return word !== '' && (rest === '' || /^(?:\$\(.*\)|`.*`)$/s.test(rest))
}

/**
 * The command that `env` with `words` after it runs, as its words; [] when it runs none; null when that cannot be told: an
 * option no env known here has, or a text of -S that env refuses. Options come first, then each word with a `=` is an
 * assignment, whatever its name. A word that is put in (isPutIn) is passed too, and the options after it are read.
 */
export function pastEnv(words: readonly string[]): string[] | null {
  // The words still to read, the next one last: a text of -S is put back in linear time.
  const left = [...words].reverse()
  if (!passOptions(left)) return null
  for (let word = left.at(-1); word !== undefined; word = left.at(-1)) {
    const putIn = isPutIn(word)
    if (!putIn && !word.includes('=')) break
    left.pop()
    // An option env does not have is passed here: it is one of the program that was put in (`env $PYTHON -m http.server`).
    if (putIn) passOptions(left)
  }
  return left.reverse()
}

/** Takes env's options off the end of `left`, up to one that cannot be read: false then. */
function passOptions(left: string[]): boolean {
  for (let word = left.at(-1); word?.startsWith('-') === true; word = left.at(-1)) {
    left.pop()
    if (word === '--') return true
    const split = readOption(word, left)
    if (split === null) return false
    for (const each of split.reverse()) left.push(each)
  }
  return true
}

/** Takes the value of the option `word` off `left` when it is the next word. What -S puts in its place, [] for any other option; null: not to be read. */
function readOption(word: string, left: string[]): string[] | null {
  if (word.startsWith('--')) {
    // GNU env takes a beginning of a long option.
    const [given = '', value] = word.slice(2).split(/=(.*)/s)
    const names = LONG_OPTIONS.filter((each) => each.startsWith(given))
    if (names.length !== 1) return null
    const taken = value ?? (LONG_VALUED.includes(names[0] ?? '') ? left.pop() ?? '' : '')
    return names[0] === 'split-string' ? splitText(taken) : []
  }
  // Short ones in a cluster, the last with its value in the same word or in the next.
  const [, valued = '', rest = ''] = /^-[0iv]*([aCPSu]?)(.*)$/s.exec(word) ?? []
  if (valued === '') return rest === '' ? [] : null
  const taken = rest === '' ? left.pop() ?? '' : rest
  return valued === 'S' ? splitText(taken) : []
}

const LONG_UNSET = /^--u(?:n(?:s(?:et?)?)?)?$/
/**
 * The readings of a command where the two families of env differ: macOS's knows no long option and takes `--unset` for
 * `-u nset`, so in `env --unset git push` it runs git. One reading for any other command.
 */
export function bothEnvs(words: readonly string[]): Array<readonly string[]> {
  if (!words.some((word) => LONG_UNSET.test(word)) || !words.some((word) => /(?:^|[\\/])env(?:\.exe)?$/i.test(word))) return [words]
  return [words, words.map((word) => (LONG_UNSET.test(word) ? word.slice(1) : word))]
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
    } else if (quote === '' && /[ \t\n\v\f\r]/.test(c)) {
      // Not `\s`: a no-break space parts no words to env.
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
