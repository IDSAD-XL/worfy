// Which files of worfy a model gets to see for an error, and what of them (worfy-insights ticket 09). Without a network and
// without an import that runs, so plain node can load it: `import { chooseFiles } from './insights-server/src/sources.ts'`.
import type { ErrorGroup } from '../../src/shared/insights/schema'

/** What scripts/source-index.mjs writes. A number is the place of a file among all of `folders`. */
export interface SourceIndex {
  /** The names of the files in each folder, with a space between. */
  folders: Record<string, string>
  /** One text for each file, with a space before and behind each name. */
  functions: string[]
  labels: Record<string, number[]>
  stops: Record<string, number[]>
  /** The first number and then the steps to the next, each to the base 36. */
  words: Record<string, string>
}

export type ErrorToExplain = Pick<ErrorGroup, 'kind' | 'label' | 'template' | 'functions'>

export const FILES_MAX = 5
/** The most characters of one file; a longer one goes in pieces. */
export const FILE_CHARS_MAX = 40_000
/** The most characters of all files together, with the numbers of their lines: with it a request stays under 100 000 tokens. */
export const FILES_CHARS_MAX = 170_000
/** A name or a word in more files than this says nothing about one of them. */
const COMMON = 12
/** These labels say where an error was caught, not where it comes from. */
const CATCHERS = ['main-uncaught', 'window']

/** The names to look for of a function in a stack: `Cycle.stop` is a method of a class, `Object.stop` one of no class. */
const namesOf = (name: string): string[] => name.split('.').filter((part) => /^[\w$]{3,}$/.test(part) && part !== 'Object')

/** The words of a template that can be found again; `<path>` and the like stand for what was taken out of it. */
const wordsOf = (template: string): Set<string> => new Set(template.replace(/<[a-z ]+>/g, ' ').toLowerCase().match(/[a-z]{4,}/g))
const reasonOf = ({ kind, template }: ErrorToExplain): string | undefined => (kind === 'autopilot-stop' ? template.replace(/^stopped: /, '') : undefined)

const listed = <T>(map: Record<string, T>, name: string): T | undefined => (Object.hasOwn(map, name) ? map[name] : undefined)

function filesOfWord(word: string, index: SourceIndex): number[] {
  let place = 0
  return (listed(index.words, word)?.split(' ') ?? []).map((step) => (place += parseInt(step, 36)))
}

/** The files with one of these functions, the names in their order; none when many files have it. */
function filesOfFunction(names: readonly string[], index: SourceIndex): number[] {
  for (const name of names) {
    const places = index.functions.flatMap((text, place) => (text.includes(` ${name} `) ? [place] : []))
    if (places.length > 0 && places.length <= COMMON) return places
  }
  return []
}

/**
 * The files an error points at, the likeliest first, at most FILES_MAX: those of the functions in its stack, the innermost first,
 * then those that write lines with its label, then those whose messages have the words of its template.
 */
export function chooseFiles(error: ErrorToExplain, index: SourceIndex): string[] {
  const { label, template, functions } = error
  const score = new Map<number, number>()
  for (const word of wordsOf(template)) {
    const places = filesOfWord(word, index)
    for (const place of places) score.set(place, (score.get(place) ?? 0) + 1 / places.length)
  }
  const best = (places: Iterable<number>): number[] => [...places].sort((a, b) => (score.get(b) ?? 0) - (score.get(a) ?? 0) || a - b)

  const chosen = new Set<number>()
  const choose = (places: Iterable<number>): void => best(places).forEach((place) => chosen.add(place))
  // The class before its method: a method of this name may be anywhere.
  for (const name of functions) choose(best(filesOfFunction(namesOf(name), index)).slice(0, 2))
  choose(listed(index.stops, reasonOf(error) ?? '') ?? [])
  if (!CATCHERS.includes(label)) choose(listed(index.labels, label) ?? [])
  choose([...score.keys()].filter((place) => score.get(place)! >= 1 / COMMON))
  const files = Object.entries(index.folders).flatMap(([folder, names]) => names.split(' ').map((name) => folder + name))
  return [...chosen].slice(0, FILES_MAX).map((place) => files[place]!)
}

/** A file as the model sees it, or the parts of it: each line with its number, a gap between two parts as `...`. */
export interface Piece {
  file: string
  text: string
}

/** Lines before and behind a match that go with it. */
const AROUND = 40
const LINE_MAX = 500
/** A word that stands this often in one file leads to no line of it. */
const OFTEN = 100

const numbered = (line: string, at: number): string => `${at + 1}| ${line.slice(0, LINE_MAX)}`

/**
 * The lines that name something of the error, the best first: a function of the stack, its label or its reason, a word of its template.
 * By indexOf and not by a regular expression: a file may have 300 000 characters, and a run on the Free plan has 10 ms of CPU.
 */
function matchesIn(text: string, lines: readonly string[], error: ErrorToExplain): number[] {
  const worth = new Map<string, number>()
  for (const word of wordsOf(error.template)) worth.set(word, 1)
  for (const name of [error.label, reasonOf(error) ?? '']) if (name !== '') for (const sign of [`[${name}]`, `'${name}'`]) worth.set(sign.toLowerCase(), 8)
  for (const name of error.functions.flatMap(namesOf)) worth.set(name.toLowerCase(), 16)

  const lower = text.toLowerCase()
  const isPart = (at: number): boolean => /[\w$]/.test(lower.charAt(at))
  const matches: { at: number; points: number }[] = []
  for (const [name, points] of worth) {
    const own: typeof matches = []
    for (let at = lower.indexOf(name); at >= 0 && own.length < OFTEN; at = lower.indexOf(name, at + name.length)) {
      // A word inside another one is another word.
      if (!isPart(at - 1) && !isPart(at + name.length)) own.push({ at, points })
    }
    if (own.length < OFTEN || points > 1) matches.push(...own)
  }

  const score = new Map<number, number>()
  let line = 0
  let end = lines[0]!.length
  for (const { at, points } of matches.sort((a, b) => a.at - b.at)) {
    while (end < at && line < lines.length - 1) end += lines[(line += 1)]!.length + 1
    score.set(line, (score.get(line) ?? 0) + points)
  }
  return [...score].sort(([a, x], [b, y]) => y - x || a - b).map(([at]) => at)
}

/** The places of the lines to show, the best first; the beginning of the file when nothing matches. */
function* wantedOf(lines: readonly string[], matches: readonly number[]): Generator<number> {
  if (matches.length === 0) yield* lines.keys()
  for (const match of matches) {
    yield match
    for (let step = 1; step <= AROUND; step += 1) yield* [match + step, match - step]
  }
}

/** The lines around the matches, until `most` characters are reached. */
function linesAround(lines: readonly string[], matches: readonly number[], most: number): number[] {
  const kept = new Set<number>()
  let size = 0
  for (const at of wantedOf(lines, matches)) {
    const line = lines[at]
    if (line === undefined || kept.has(at)) continue
    size += numbered(line, at).length + 1
    if (size > most) break
    kept.add(at)
  }
  return [...kept].sort((a, b) => a - b)
}

/** What of the files goes to the model, in their order: the likeliest has first right to the place there is. */
export function piecesOf(files: ReadonlyMap<string, string>, error: ErrorToExplain): Piece[] {
  let left = FILES_CHARS_MAX
  return [...files].flatMap(([file, text]) => {
    const lines = text.split('\n')
    let shown = text.length > FILE_CHARS_MAX ? undefined : lines.map(numbered).join('\n')
    if (shown === undefined || shown.length > left) {
      const kept = linesAround(lines, matchesIn(text, lines, error), Math.min(FILE_CHARS_MAX, left))
      shown = kept.map((at, place) => `${place > 0 && kept[place - 1] !== at - 1 ? '...\n' : ''}${numbered(lines[at]!, at)}`).join('\n')
    }
    left -= shown.length
    return shown === '' ? [] : [{ file, text: shown }]
  })
}
