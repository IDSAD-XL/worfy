// Which lines of a merged change are counted, and as what (worfy-insights ticket 03): the code, its tests or its documents.
// A line counts when a person or an agent may have written it: not one of a lock file, a snapshot, a generated or a
// binary file, not a blank one, and not one longer than LINE_MAX characters, which is data or minified code.
//
// Paths are git's own, with `/` on every system. The patch is read as it comes from git, line by line; nothing of it is
// kept but the counts by file, until merged.ts has asked git which files are generated.
import { StringDecoder } from 'node:string_decoder'
import { isLockFile, unquotePath } from '../../../shared/changes/parse'

export type LineKind = 'code' | 'tests' | 'docs'

export const LINE_MAX = 1_000
/** The most characters of one line of the patch that are kept while it is read: more than a path has. */
const KEPT_MAX = 20_000

const TEST_FOLDERS: ReadonlySet<string> = new Set(['test', 'tests', '__tests__', 'spec'])
const TEST_FILE = /\.(?:test|spec)\.|_test\.|^test_/
const DOC_FILE = /\.(?:md|mdx|rst|txt)$/

/** What the file at `path` holds; null when its lines are nobody's work. A document of the tests is one of the tests. */
export function kindOf(path: string): LineKind | null {
  const folders = path.toLowerCase().split('/')
  const name = folders.pop() ?? ''
  if (isLockFile(path) || name.endsWith('.snap') || folders.includes('__snapshots__')) return null
  if (folders.some((folder) => TEST_FOLDERS.has(folder)) || TEST_FILE.test(name)) return 'tests'
  if (folders.includes('docs') || DOC_FILE.test(name)) return 'docs'
  return 'code'
}

export interface FileLines {
  added: number
  deleted: number
}

/** The path of a `---` or `+++` line; null for `/dev/null`. Git ends a name with a space in it with a TAB. */
function pathOf(text: string): string | null {
  const name = unquotePath(text.replace(/\t$/, ''))
  return name === '/dev/null' ? null : name.slice(2)
}

const HUNK = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/

/**
 * Reads the output of `git diff` in chunks and counts the lines of each file. A hunk ends when the lines its header names
 * have run out, so a deleted line that reads `-- x` is no header. A binary file has no hunk.
 */
export class PatchLines {
  readonly files = new Map<string, FileLines>()
  private readonly decoder = new StringDecoder('utf8')
  private line = ''
  /** The file the next hunk is of. */
  private path = ''
  /** How many lines of the open hunk are still to come, on each side. */
  private old = 0
  private new = 0

  write(chunk: Buffer): void {
    const parts = this.decoder.write(chunk).split('\n')
    const rest = parts.pop() ?? ''
    for (const part of parts) {
      this.keep(part)
      this.end()
    }
    this.keep(rest)
  }

  private keep(part: string): void {
    if (this.line.length < KEPT_MAX) this.line += part.slice(0, KEPT_MAX)
  }

  private end(): void {
    const line = this.line
    this.line = ''
    if (this.old > 0 || this.new > 0) {
      const side = line[0]
      if (side === '\\') return
      if (side !== '+') this.old -= 1
      if (side !== '-') this.new -= 1
      const text = line.slice(1).replace(/\r$/, '')
      if ((side !== '+' && side !== '-') || text.length > LINE_MAX || text.trim() === '') return
      const file = this.files.get(this.path) ?? { added: 0, deleted: 0 }
      file[side === '+' ? 'added' : 'deleted'] += 1
      this.files.set(this.path, file)
      return
    }
    if (line.startsWith('--- ')) this.path = pathOf(line.slice(4)) ?? ''
    // Of a file that was moved its new name counts; of one that was deleted the name it had.
    else if (line.startsWith('+++ ')) this.path = pathOf(line.slice(4)) ?? this.path
    else {
      const hunk = HUNK.exec(line)
      if (hunk === null) return
      this.old = Number(hunk[1] ?? 1)
      this.new = Number(hunk[2] ?? 1)
    }
  }
}
