// The code a request of a Code story holds when Masking is on and the model reads no file itself (worfy-polish ticket 563):
// the changed files as they are in one commit, read from git's objects and never from the working tree, so a link in a
// colleague's change leads nowhere. A commit that is not in the clone (a colleague's head never fetched) gives no
// file: the diff alone then says what the lines of the new files are.
import * as nativePath from 'node:path'
import { PLACEHOLDER } from '../../shared/masking/placeholders'
import { refTree, runGit, type CatFileRunner, type RefGitRunner } from '../workflow/main-ref'

/** The most characters of files one request holds, before Masking; a file that does not fit is left out whole, and named. */
export const FILES_MAX_CHARS = 200_000
/** The largest file read: a quote of a larger one is checked against the diff alone. */
const FILE_MAX_BYTES = 8 * 1024 * 1024
/** The most characters of paths one git command gets: the command line of Windows takes 32,767. */
const PATHS_MAX_CHARS = 16_000

/** A file of a diff: its path after the change and the lines the diff shows of it, by their number there. */
export interface DiffFile {
  path: string
  lines: ReadonlyMap<number, string>
}

const ESCAPES: Readonly<Record<string, number>> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, '\\': 92 }

/** `quoted`, a name git put in quotes with the bytes of other letters escaped, as it is. */
function unquoted(quoted: string): string {
  const bytes: Buffer[] = []
  for (const [piece, octal, letter] of quoted.slice(1, -1).matchAll(/\\([0-7]{3})|\\(.)|[^\\]+/gu)) {
    bytes.push(octal !== undefined ? Buffer.from([Number.parseInt(octal, 8)]) : letter !== undefined ? Buffer.from([ESCAPES[letter] ?? letter.charCodeAt(0)]) : Buffer.from(piece))
  }
  return Buffer.concat(bytes).toString('utf8')
}

/** A path as git writes it in a header, `b/src/a.ts`, or in quotes. Null for no file. */
function pathOf(written: string): string | null {
  const name = written.replace(/[\t\r].*$/u, '')
  const path = name.startsWith('"') ? unquoted(name) : name
  return path === '/dev/null' ? null : path.replace(/^b\//u, '')
}

const HUNK = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/u

/** A line of a diff: of a header, the head of a hunk, or a line of code, whose `at` is its number in the new file. */
interface DiffLine {
  is: 'header' | 'hunk' | 'both' | 'new' | 'old' | 'note'
  text: string
  at: number
}

/** The lines of `diff`. What a hunk holds is told by its counts: a line of code may read like a header. */
function* linesOfDiff(diff: string): Generator<DiffLine> {
  /** The lines of the hunk still to come, and the number of the next new one. */
  let [before, after, at] = [0, 0, 0]
  for (const text of diff.split('\n')) {
    if (before > 0 || after > 0) {
      const mark = text.charAt(0)
      if (mark === '\\') {
        yield { is: 'note', text, at }
        continue
      }
      if (mark !== '+') before -= 1
      if (mark !== '-') after -= 1
      yield { is: mark === '+' ? 'new' : mark === '-' ? 'old' : 'both', text, at }
      if (mark !== '-') at += 1
      continue
    }
    const hunk = HUNK.exec(text)
    if (hunk !== null) [before, after, at] = [Number(hunk[1] ?? 1), Number(hunk[3] ?? 1), Number(hunk[2])]
    yield { is: hunk === null ? 'header' : 'hunk', text, at }
  }
}

/** The files `diff` adds or changes. A deleted file has no new lines, and a renamed or binary one without a hunk is not among them. */
export function diffFiles(diff: string): DiffFile[] {
  const files: { path: string; lines: Map<number, string> }[] = []
  let current: { path: string; lines: Map<number, string> } | null = null
  for (const { is, text, at } of linesOfDiff(diff)) {
    if (is === 'new' || is === 'both') current?.lines.set(at, text.slice(1).replace(/\r$/u, ''))
    else if (is === 'header' && text.startsWith('diff --git ')) current = null
    else if (is === 'header' && text.startsWith('+++ ')) {
      const path = pathOf(text.slice(4))
      current = path === null ? null : { path, lines: new Map() }
      if (current !== null) files.push(current)
    }
  }
  return files
}

/**
 * `diff` as Masking can read it: the names in its headers as they are, not as bytes, and the heads of the hunks without
 * the line of code git repeats behind them, which it cuts at 80 bytes, in the middle of a value too.
 */
export function readableDiff(diff: string): string {
  const lines: string[] = []
  for (const { is, text } of linesOfDiff(diff)) {
    if (is === 'header') lines.push(text.replace(/"(?:[^"\\]|\\.)*"/gu, (quoted) => unquoted(quoted).replace(/\p{Cc}/gu, ' ')))
    else lines.push(is === 'hunk' ? (HUNK.exec(text)?.[0] ?? text) : text)
  }
  return lines.join('\n')
}

/** The code `diff` shows as it is after the change and as it was before, without the marks at the start of the lines. */
export function sidesOf(diff: string): string[] {
  const [after, before]: [string[], string[]] = [[], []]
  for (const { is, text } of linesOfDiff(diff)) {
    if (is === 'new' || is === 'both') after.push(text.slice(1))
    if (is === 'old' || is === 'both') before.push(text.slice(1))
  }
  return [after, before].flatMap((lines) => (lines.length === 0 ? [] : [lines.join('\n')]))
}

/** A path inside the repository, as `git ls-tree` takes it. */
const insideRepo = (path: string): boolean => path !== '' && !nativePath.posix.isAbsolute(path) && !path.split('/').includes('..')

/** The text files of `paths` in `commit` of the repository `folder` lies in, by path; null when git cannot read the commit. */
export async function filesAt(folder: string, commit: string, paths: readonly string[], git: RefGitRunner = runGit, cat?: CatFileRunner): Promise<Map<string, string> | null> {
  const wanted = [...new Set(paths)].filter(insideRepo)
  if (wanted.length === 0) return new Map()
  try {
    // The paths of a diff are from the top of the repository, and the Project may be a folder in it.
    const top = (await git(folder, ['rev-parse', '--show-toplevel'])).trim()
    const texts = new Map<string, string>()
    for (const part of inParts(wanted)) {
      const read = await refTree({ top, sha: commit, committedAt: 0 }, '', part, git, cat).texts(part, FILE_MAX_BYTES)
      for (const [path, text] of read) if (!text.includes('\0')) texts.set(path, text)
    }
    return texts
  } catch {
    return null
  }
}

/** `paths` in parts of at most PATHS_MAX_CHARS. */
function inParts(paths: readonly string[]): string[][] {
  const parts: string[][] = []
  let room = 0
  for (const path of paths) {
    if (parts.length === 0 || path.length > room) {
      parts.push([])
      room = PATHS_MAX_CHARS
    }
    parts.at(-1)!.push(path)
    room -= path.length
  }
  return parts
}

/** What a request says of a file it does not hold. */
export interface LeftFile {
  path: string
  why: string
}

const TEST = /(?:^|\/)(?:tests?|specs?|__tests__|fixtures)\/|[._-](?:test|spec)\.[^/]+$|(?:^|\/)test_[^/]+$/iu
const PROSE = /\.(?:mdx?|txt|rst|adoc|json|ya?ml|lock|snap|svg|csv)$/iu
/** The place of a file in the queue for the room of a request: the code first, then its tests, then docs and data. A guess by the name: it sets the order only. */
const rankOf = (path: string): number => (PROSE.test(path) ? 2 : TEST.test(path) ? 1 : 0)

/** The files of `paths` that fit a request, in that order, and those left out: the one at the path `first` goes before all, then the code, and of it the smaller files, so one large file takes no other's place. */
export function chosenFiles(paths: readonly string[], texts: ReadonlyMap<string, string> | null, { room: most = FILES_MAX_CHARS, first }: { room?: number; first?: string | undefined } = {}): { files: { path: string; text: string }[]; left: LeftFile[] } {
  const all = [...new Set(paths)]
  if (texts === null) return { files: [], left: all.map((path) => ({ path, why: 'its commit is not in the clone of this Machine' })) }
  let room = most
  const place = (path: string): number => (path === first ? -1 : rankOf(path))
  const fits = new Set<string>()
  for (const [path, text] of [...texts].sort(([one, a], [other, b]) => place(one) - place(other) || a.length - b.length)) {
    if (text.length > room) continue
    room -= text.length
    fits.add(path)
  }
  return {
    files: all.flatMap((path) => (fits.has(path) ? [{ path, text: texts.get(path) ?? '' }] : [])),
    left: all.flatMap((path) => (fits.has(path) ? [] : [{ path, why: texts.has(path) ? 'the request has no room for it' : 'not a text file of this commit' }])),
  }
}

/** `masked`, a file after Masking, with the number of each line in the real file: a hidden value may take several of them. */
export function numbered(masked: string, valueOf: (placeholder: string) => string | undefined): string {
  let number = 1
  const lines = masked.split('\n')
  if (lines.at(-1) === '') lines.pop()
  return lines
    .map((line) => {
      const out = `${String(number)}\t${line.replace(/\r$/u, '')}`
      number += 1
      for (const placeholder of line.match(PLACEHOLDER) ?? []) number += (valueOf(placeholder) ?? '').split('\n').length - 1
      return out
    })
    .join('\n')
}

/** The lines of `text`, a file of `numbered`, from about `from` to about `to`. */
export function excerpt(text: string, from: number, to: number): string {
  const around = 5
  return text
    .split('\n')
    .filter((line) => {
      const number = Number.parseInt(line, 10)
      return number >= from - around && number <= to + around
    })
    .join('\n')
}
