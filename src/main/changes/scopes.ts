// The scopes of part 1 of the Changes screen over one repository of a Ticket (worfy-changes-view ticket 02;
// ADR-0110), with the git commands each one reads:
//
// - All changes (default): `git diff <merge-base>` — the work tree of the worktree against the merge-base with the
//   base, so the commits and what is not committed yet; plus the new files `ls-files --others --exclude-standard`
//   gives, each through `diff --no-index /dev/null <file>`; a new link is read by its target (`linkTarget`), never
//   through it. A branch checked out nowhere: `git diff <merge-base> <branch>`, no new files.
// - Uncommitted (only a worktree): `git diff HEAD` plus the new files.
// - Commit: `git log <merge-base>..HEAD` lists the commits, `git show <sha>` gives one (a merge against its first
//   parent).
// - Compare against: All changes with any branch of `for-each-ref` in place of the base.
//
// The list of files is always whole (`--raw --numstat`); a file's patch is read only when asked for (`changes.file`)
// and comes folded past FOLD_LINES or FOLD_BYTES, for a lock file and for a `linguist-generated` one, unless the
// screen asks to expand it; even then no patch is read past PATCH_MAX_BYTES. All git goes through the reading
// runner of src/main/changes/git.ts.
import { createHash } from 'node:crypto'
import { lstat, open, readlink } from 'node:fs/promises'
import { join } from 'node:path'
import { foldOf, isRepoPath, isWorkflowPath, patchOfPath, parseCommits, parseDiffList, parseGenerated, parseNumstat, parsePatch, parseRawList, splitZ, COMMIT_FORMAT, FOLD_BYTES, type ListedFile } from '../../shared/changes/parse'
import type { ChangedFile, ChangesCommit, ChangesScope, DiffHunk, FileDiff, ScopeKind } from '../../shared/changes/types'
import { gitProbe, mergeBase, pickBase, safeRef, type BaseFacts, type BaseSource } from './base'
import type { ChangesGit, GitRead } from './git'
import type { RepoSubject } from './subjects'

/** The most bytes of one file's patch read even when the screen asks to expand it. */
export const PATCH_MAX_BYTES = 64 * 1024 * 1024
/** «Show whole file»: context lines enough for any file the screen shows. */
export const WHOLE_FILE_CONTEXT = 100_000_000
/** The most commits `changes.commits` lists. */
export const COMMITS_MAX = 500
/** How many `diff --no-index` runs for the new files go at once. */
const UNTRACKED_AT_ONCE = 8
/** How many files one `git diff` asked for by their paths takes: a command line of Windows holds 32 767 characters. */
const ASKED_PATHS = 50

/** What the scopes of one repository read with. */
export interface ChangesContext {
  subject: RepoSubject
  git: ChangesGit
  /** The Profile's facts that pick the base. */
  facts: BaseFacts
  /** The Tickets root from this repository's top folder (`.scratch`) in Full mode; null when the workflow is not in it. */
  workflowPrefix: string | null
  /** The most bytes of an expanded patch; PATCH_MAX_BYTES when absent (tests set a smaller one). */
  patchMaxBytes?: number | undefined
  /**
   * The base commit of a pull request (worfy-pr-review ticket 06): All changes is its head against the merge-base with
   * it, whatever the Profile names; absent for a Ticket.
   */
  base?: string | undefined
}

/** The base of a repository's changes: the branch and the merge-base of the Ticket with it. */
export interface RepoBase {
  ref: string
  from: BaseSource | 'compare' | 'pr'
  mergeBase: string
}

/** The answer for one repository; `error` says why it has no files (no base, a git failure). */
export interface RepoChanges {
  repo: string
  kind: RepoSubject['kind']
  branch: string
  scope: ScopeKind
  base: RepoBase | null
  headSha: string
  /** The work tree is part of the scope: what is not committed is shown too. */
  workTree: boolean
  files: ChangedFile[]
  additions: number
  deletions: number
  error: string | null
}

/** A file of `changes.file`: its path, its old path after a rename, and whether git does not track it yet. */
export interface FileTarget {
  path: string
  oldPath?: string | null | undefined
  untracked?: boolean | undefined
}

export interface ReadOptions {
  /** Hide whitespace: `-w --ignore-cr-at-eol`. */
  hideWhitespace?: boolean | undefined
}

export interface FileOptions extends ReadOptions {
  /** «Show whole file»: the hunks hold every line of the file. */
  whole?: boolean | undefined
  /** «Show» on a folded patch: read it anyway, up to PATCH_MAX_BYTES. */
  expand?: boolean | undefined
}

/** The scopes the subject has: Uncommitted only where there is a work tree (never for a pull request). */
export function scopeKinds(subject: RepoSubject): ScopeKind[] {
  return subject.kind === 'worktree' ? ['all', 'uncommitted', 'commit', 'compare'] : ['all', 'commit', 'compare']
}

const failed = (what: string, read: GitRead): Error => new Error(`${what} failed: ${read.stderr.trim().split('\n')[0] || `exit code ${String(read.code)}`}`)

/** The base and the merge-base: by the Profile (pickBase), or `compare` in its place. */
export async function resolveBase(context: ChangesContext, compare?: string): Promise<RepoBase> {
  const { subject, git } = context
  const probe = gitProbe(subject.cwd, git)
  let ref: string
  let from: RepoBase['from']
  if (compare !== undefined) {
    if (!(await probe.exists(compare))) throw new Error(`No branch ${compare} in ${subject.repo}`)
    ref = compare
    from = 'compare'
  } else if (context.base !== undefined) {
    if (!(await probe.exists(context.base))) throw new Error(`No commit ${context.base} in ${subject.repo}`)
    ref = context.base
    from = 'pr'
  } else {
    const picked = await pickBase(context.facts, probe)
    if (picked === null) throw new Error(`No base branch in ${subject.repo}: neither worktree.base of the Profile nor origin/main nor a local main exists`)
    ref = picked.ref
    from = picked.from
  }
  const sha = await mergeBase(subject.cwd, ref, subject.head, git)
  if (sha === null) throw new Error(`${subject.branch} and ${ref} have no common commit`)
  return { ref, from, mergeBase: sha }
}

/** What a scope reads: the revisions of `git diff`, or the commit of `git show`. */
type Range = { kind: 'diff'; revs: string[]; untracked: boolean; base: RepoBase | null; workTree: boolean } | { kind: 'show'; sha: string; base: null; workTree: false }

const SHA = /^[0-9a-f]{7,64}$/u

async function rangeOf(context: ChangesContext, scope: ChangesScope): Promise<Range> {
  const { subject } = context
  const worktree = subject.kind === 'worktree'
  switch (scope.kind) {
    case 'all':
    case 'compare': {
      const base = await resolveBase(context, scope.kind === 'compare' ? scope.ref : undefined)
      return { kind: 'diff', revs: worktree ? [base.mergeBase] : [base.mergeBase, subject.head], untracked: worktree, base, workTree: worktree }
    }
    case 'uncommitted':
      if (!worktree) throw new Error(`The branch ${subject.branch} is checked out nowhere: it has nothing uncommitted`)
      return { kind: 'diff', revs: ['HEAD'], untracked: true, base: null, workTree: true }
    case 'commit': {
      if (!SHA.test(scope.sha) || !(await gitProbe(subject.cwd, context.git).exists(scope.sha))) throw new Error(`No commit ${scope.sha} in ${subject.repo}`)
      return { kind: 'show', sha: scope.sha, base: null, workTree: false }
    }
  }
}

const whitespace = (options: ReadOptions): string[] => (options.hideWhitespace ? ['-w', '--ignore-cr-at-eol'] : [])

/** The command that reads the range: `diff <revs>` or `show <sha>`, with `extra` options, and the paths after `--`. */
function rangeArgs(range: Range, extra: string[], paths: string[] = []): string[] {
  return range.kind === 'diff' ? ['diff', ...extra, ...range.revs, '--', ...paths] : ['show', '--format=', '--diff-merges=first-parent', ...extra, range.sha, '--', ...paths]
}

const LIST_FLAGS = ['--raw', '--numstat', '-z', '-M', '--no-abbrev']

/** The paths `ls-files --others --exclude-standard` gives: new files git does not track, without the ignored ones. */
async function untrackedPaths(context: ChangesContext): Promise<string[]> {
  const read = await context.git(context.subject.cwd, ['ls-files', '--others', '--exclude-standard', '-z'])
  if (read.code !== 0) throw failed('git ls-files', read)
  // A folder with `/` at its end is a repository inside this one: not a file of it.
  return splitZ(read.stdout).filter((path) => path !== '' && !path.endsWith('/'))
}

/** What reading a new file gave: its counts, and for a link its target as git would store it. */
interface NewFile {
  additions: number | null
  deletions: number | null
  link: Buffer | null
}

/** The target of the link at `path`, never followed; null for a file. On Windows with `/`, as git stores it. */
async function linkTarget(context: ChangesContext, path: string): Promise<Buffer | null> {
  const file = join(context.subject.cwd, path)
  if (!(await lstat(file)).isSymbolicLink()) return null
  const target = await readlink(file, { encoding: 'buffer' })
  return process.platform === 'win32' ? Buffer.from(target.toString('utf8').replaceAll('\\', '/')) : target
}

/** A new link as git shows it once added: its target is its text, one line unless the target holds a line break. */
function linkHunks(target: Buffer): DiffHunk[] {
  const text = target.toString('utf8')
  const lines = text.replace(/\n$/u, '').split('\n')
  const patch = ['diff --git a/link b/link', `@@ -0,0 +1${lines.length === 1 ? '' : `,${lines.length}`} @@`, ...lines.map((line) => `+${line}`), ...(text.endsWith('\n') ? [] : ['\\ No newline at end of file'])]
  return parsePatch(patch.join('\n'))[0]!.hunks
}

/**
 * Reads a new file: a link by its target — `diff --no-index` would look inside a folder it points to —, a file with
 * `diff --no-index --numstat /dev/null <file>` (exit code 1 means it differs, and also that git could not reach the
 * file: then there is no entry). Throws when the file cannot be read.
 */
async function readNewFile(context: ChangesContext, path: string, options: ReadOptions): Promise<NewFile> {
  const link = await linkTarget(context, path)
  if (link !== null) return { additions: linkHunks(link).reduce((sum, hunk) => sum + hunk.lines.length, 0), deletions: 0, link }
  const read = await context.git(context.subject.cwd, ['diff', '--no-index', '--numstat', '-z', ...whitespace(options), '--', '/dev/null', path])
  const [entry] = parseNumstat(read.stdout)
  if (read.code !== 0 && !(read.code === 1 && entry)) throw failed(`git diff --no-index of ${path}`, read)
  return { additions: entry ? entry.additions : 0, deletions: entry ? entry.deletions : 0, link }
}

/** A path as a line of `--stdin-paths`: in `"…"` with C escapes when git would read the plain name otherwise. */
const stdinPath = (path: string): string => (/^"|\n|\r$/u.test(path) ? `"${path.replace(/["\\]/gu, '\\$&').replaceAll('\n', '\\n').replaceAll('\r', '\\r')}"` : path)

/**
 * The blob ids of the new files' bytes as they are (`hash-object --no-filters --stdin-paths`; without `-w`: nothing
 * is written; `--no-filters`: no clean filter runs). For a file with a filter or an end-of-line conversion of
 * `.gitattributes` the id differs from the one `git add` would give. hash-object stops at the first path it cannot
 * open and follows a link, so it gets only the files that were read; the id of a link is counted from its target.
 */
async function untrackedBlobs(context: ChangesContext, read: ReadonlyMap<string, NewFile>): Promise<Map<string, string>> {
  const blobs = new Map<string, string>()
  const hashable: string[] = []
  // The names of the objects are as long as the head's: 64 digits in a repository of SHA-256.
  const algorithm = context.subject.headSha.length === 64 ? 'sha256' : 'sha1'
  for (const [path, { link }] of read) {
    if (link === null) hashable.push(path)
    else blobs.set(path, createHash(algorithm).update(`blob ${link.length}\0`).update(link).digest('hex'))
  }
  if (hashable.length === 0) return blobs
  const hashed = await context.git(context.subject.cwd, ['hash-object', '--no-filters', '--stdin-paths'], { input: `${hashable.map(stdinPath).join('\n')}\n` })
  if (hashed.code !== 0) return blobs
  const lines = hashed.stdout.split('\n')
  hashable.forEach((path, index) => {
    const blob = lines[index]?.trim()
    if (blob) blobs.set(path, blob)
  })
  return blobs
}

/** `items` in groups of ASKED_PATHS. */
const chunksOf = <T>(items: readonly T[]): T[][] => Array.from({ length: Math.ceil(items.length / ASKED_PATHS) }, (_, index) => items.slice(index * ASKED_PATHS, (index + 1) * ASKED_PATHS))

/**
 * `files` of a `git diff <revs>` against the work tree without the binary ones that were only written again: with
 * `diff.autoRefreshIndex=false` numstat leaves out a text whose stat alone changed, but names a binary file (`-`, `-`)
 * all the same. A patch does not: git compares the two sides for it and prints nothing when they are equal. The paths
 * are asked for ASKED_PATHS at a time; a file whose answer cannot be told stays in the list. So does one whose name is
 * not in NFC: on macOS git turns an argument into NFC (`core.precomposeunicode`) and would find no such file.
 */
async function withoutTouched(context: ChangesContext, revs: string[], files: ListedFile[]): Promise<ListedFile[]> {
  const asked = files.filter((file) => file.binary && file.status === 'M' && file.newBlob === null && file.path === file.path.normalize('NFC')).map((file) => file.path)
  const same = new Set<string>()
  await runPool(chunksOf(asked), UNTRACKED_AT_ONCE, async (paths) => {
    const read = await context.git(context.subject.cwd, ['diff', '--patch', '--no-renames', ...revs, '--', ...paths])
    if (read.code !== 0) return
    const differ = parsePatch(read.stdout).map((patch) => patch.newPath)
    if (differ.some((path) => path === null || !paths.includes(path))) return
    for (const path of paths) if (!differ.includes(path)) same.add(path)
  })
  return files.filter((file) => !same.has(file.path))
}

/** The file is there and cannot be opened to read: no permission, or another program holds it (Windows). */
async function unreadable(context: ChangesContext, path: string): Promise<boolean> {
  const file = join(context.subject.cwd, path)
  try {
    // Only a file is opened: git reads a link by its target, and opening a pipe would wait for its writer.
    if ((await lstat(file)).isFile()) await (await open(file, 'r')).close()
    return false
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    return code !== 'ENOENT' && code !== 'ENOTDIR'
  }
}

/**
 * The files of `git diff <revs>` against the work tree, in one run of git. `--numstat` ends the whole run at the first
 * file it cannot open (exit code 128); only then the names are read alone (`--raw`: it counts no lines, and a file it
 * cannot open while it looks for renames is no failure to it), and the files that can be opened are counted ASKED_PATHS at a time. One that cannot stays in the list with its counts unknown. The
 * failure is told by trying to open the files, not by git's words, which come in the person's language: when every file
 * opens, or git fails again, it is an error as any other.
 */
async function workTreeDiff(context: ChangesContext, revs: string[], renames: '-M' | '--no-renames', options: ReadOptions = {}): Promise<ListedFile[]> {
  const diff = (what: string[], files: ListedFile[] = []): Promise<GitRead> =>
    context.git(context.subject.cwd, ['diff', ...what, '-z', renames, '--no-abbrev', ...revs, '--', ...files.flatMap((file) => (file.oldPath === null ? [file.path] : [file.oldPath, file.path]))])
  const counts = ['--raw', '--numstat', ...whitespace(options)]
  const read = await diff(counts)
  if (read.code === 0) return withoutTouched(context, revs, parseDiffList(read.stdout))
  // Stopped at a limit, or never started: a second run would be no better.
  const names = read.code === null ? null : await diff(['--raw'])
  if (names?.code !== 0) throw failed('git diff', read)
  const all = parseRawList(names.stdout)
  // The files that do not open and the folders they are in: a path given to git stands for all under it too, so a file
  // whose name is now such a folder is not asked for either.
  const closed = new Set<string>()
  await runPool(all, UNTRACKED_AT_ONCE, async (file) => {
    if (file.status === 'D' || !(await unreadable(context, file.path))) return
    for (let end = file.path.length; end > 0; end = file.path.lastIndexOf('/', end - 1)) closed.add(file.path.slice(0, end))
  })
  if (closed.size === 0) throw failed('git diff', read)
  const blocked = new Set(all.filter((file) => closed.has(file.path) || (file.oldPath !== null && closed.has(file.oldPath))))
  const counted = new Map<string, ListedFile>()
  await runPool(chunksOf(all.filter((file) => !blocked.has(file))), UNTRACKED_AT_ONCE, async (files) => {
    const part = await diff(counts, files)
    if (part.code !== 0) throw failed('git diff', part)
    for (const file of parseDiffList(part.stdout)) counted.set(file.path, file)
  })
  // Of a file git was asked for and did not name only the stat changed, unless git could not find it by the name it was
  // given: one not in NFC (see withoutTouched), or not in UTF-8, which is read with U+FFFD in place of its bytes.
  const found = (path: string): boolean => path === path.normalize('NFC') && !path.includes('\uFFFD')
  const listed = all.flatMap((file) => (blocked.has(file) ? file : (counted.get(file.path) ?? (found(file.path) ? [] : file))))
  return withoutTouched(context, revs, listed)
}

/** The paths of `paths` git marks `linguist-generated`: in the work tree's attributes, or those of `source`. */
async function generatedPaths(context: ChangesContext, paths: string[], source: string | null): Promise<Set<string>> {
  if (paths.length === 0) return new Set()
  const args = ['check-attr', '-z', '--stdin', ...(source !== null ? [`--source=${source}`] : []), 'linguist-generated']
  const read = await context.git(context.subject.cwd, args, { input: `${paths.join('\0')}\0` })
  // An old git without --source, or no attributes at all: nothing is generated.
  return read.code === 0 ? parseGenerated(read.stdout) : new Set()
}

/** The revision whose attributes count: the work tree's for a worktree scope, else the commit the changes end at. */
const attributeSource = (context: ChangesContext, range: Range): string | null => (range.kind === 'show' ? range.sha : range.workTree ? null : context.subject.head)

function runPool<T>(items: readonly T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const item = items[next++]!
      await task(item)
    }
  }
  return Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker)).then(() => undefined)
}

/**
 * The paths whose work tree's side differs from the head in content or in mode (worfy-changes-view ticket 09): the
 * files whose lines on that side are not all committed. Read as the list of files is (`--raw --numstat`): `--name-only`
 * would name a committed file that was only written again (ADR-0110). The head is the one the answer names (`headSha`,
 * read with the worktree list), not HEAD as it is now: an agent's commit between the two reads would otherwise tell a
 * file against another commit than the answer names. Renames come as the old and the new path (`--no-renames`), so a
 * file moved and not committed is one of them by its new path.
 */
async function uncommittedPaths(context: ChangesContext): Promise<Set<string>> {
  const head = SHA.test(context.subject.headSha) ? context.subject.headSha : 'HEAD'
  return new Set((await workTreeDiff(context, [head], '--no-renames')).map((file) => file.path))
}

function changedFile(context: ChangesContext, listed: ListedFile, generated: Set<string>, untracked: boolean, uncommitted: boolean): ChangedFile {
  return {
    ...listed,
    untracked,
    uncommitted,
    workflow: isWorkflowPath(listed.path, context.workflowPrefix),
    // A file that could not be read (no counts, not binary) is never folded: opened, it says why.
    fold: listed.additions === null ? null : foldOf({ ...listed, generated: generated.has(listed.path) }),
  }
}

/** The files of a scope in one repository, sorted by path. Never throws: a failure is the answer's `error`. */
export async function listChanges(context: ChangesContext, scope: ChangesScope, options: ReadOptions = {}): Promise<RepoChanges> {
  const { subject } = context
  const answer = (fields: Partial<RepoChanges>): RepoChanges => ({
    repo: subject.repo,
    kind: subject.kind,
    branch: subject.branch,
    scope: scope.kind,
    base: null,
    headSha: subject.headSha,
    workTree: false,
    files: [],
    additions: 0,
    deletions: 0,
    error: null,
    ...fields,
  })
  try {
    const range = await rangeOf(context, scope)
    let tracked: ListedFile[]
    if (range.kind === 'diff' && range.workTree) tracked = await workTreeDiff(context, range.revs, '-M', options)
    else {
      const read = await context.git(subject.cwd, rangeArgs(range, [...LIST_FLAGS, ...whitespace(options)]))
      if (read.code !== 0) throw failed(`git ${range.kind}`, read)
      tracked = parseDiffList(read.stdout)
    }
    const fresh: ListedFile[] = []
    if (range.kind === 'diff' && range.untracked) {
      const paths = await untrackedPaths(context)
      const files = new Map<string, NewFile>()
      await runPool(paths, UNTRACKED_AT_ONCE, async (path) => {
        // A file that cannot be read stays in the list with its counts unknown; `changes.file` says why.
        const file = await readNewFile(context, path, options).catch(() => null)
        if (file !== null) files.set(path, file)
      })
      const blobs = await untrackedBlobs(context, files)
      for (const path of paths) {
        const { additions, deletions } = files.get(path) ?? { additions: null, deletions: null }
        fresh.push({ path, oldPath: null, status: 'A', additions, deletions, binary: files.has(path) && additions === null && deletions === null, oldMode: null, newMode: null, oldBlob: null, newBlob: blobs.get(path) ?? null })
      }
    }
    const generated = await generatedPaths(context, [...tracked, ...fresh].map((file) => file.path), attributeSource(context, range))
    // Which files hold what HEAD does not: every file of Uncommitted; of All changes and Compare against on a worktree,
    // the ones git lists against HEAD and the new ones; none of a branch or a commit (no work tree is read there).
    const dirty = range.workTree && scope.kind !== 'uncommitted' ? await uncommittedPaths(context) : null
    const isUncommitted = (path: string, untracked: boolean): boolean => range.workTree && (untracked || dirty === null || dirty.has(path))
    const files = [...tracked.map((file) => changedFile(context, file, generated, false, isUncommitted(file.path, false))), ...fresh.map((file) => changedFile(context, file, generated, true, isUncommitted(file.path, true)))].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    return answer({
      base: range.base,
      workTree: range.workTree,
      files,
      additions: files.reduce((sum, file) => sum + (file.additions ?? 0), 0),
      deletions: files.reduce((sum, file) => sum + (file.deletions ?? 0), 0),
    })
  } catch (error) {
    return answer({ error: error instanceof Error ? error.message : String(error) })
  }
}

/** The size of a blob (`cat-file -s`), or of the file in the work tree when the side is the work tree's. */
async function sideSize(context: ChangesContext, blob: string | null, path: string | null, workTree: boolean): Promise<number | null> {
  if (blob !== null) {
    const read = await context.git(context.subject.cwd, ['cat-file', '-s', blob])
    const size = Number(read.stdout.trim())
    if (read.code === 0 && Number.isFinite(size)) return size
  }
  if (workTree && path !== null) {
    try {
      // lstat: a link is its own size (the length of its target path, as its blob), not that of the file it points to.
      return (await lstat(join(context.subject.cwd, path))).size
    } catch {
      return null
    }
  }
  return null
}

/** One file of a scope: its hunks, or folded, or a binary file's sizes. Throws when git fails or the file is not in the scope. */
export async function fileDiff(context: ChangesContext, scope: ChangesScope, target: FileTarget, options: FileOptions = {}): Promise<FileDiff> {
  const { subject, git } = context
  // A path outside the repository is never read, whatever the caller sent (the channel's schema refuses it too).
  for (const path of [target.path, target.oldPath]) if (path !== null && path !== undefined && !isRepoPath(path)) throw new Error(`${path} is not a path inside ${subject.repo}`)
  const range = await rangeOf(context, scope)
  const untracked = target.untracked === true && range.kind === 'diff' && range.untracked
  const paths = target.oldPath && target.oldPath !== target.path ? [target.oldPath, target.path] : [target.path]
  let listed: ListedFile | undefined
  let link: Buffer | null = null
  if (untracked) {
    // `diff --no-index` reads any file it is given: only a new file git itself lists is one of this scope.
    if (!(await untrackedPaths(context)).includes(target.path)) throw new Error(`${target.path} is not a new file of ${subject.repo}`)
    const file = await readNewFile(context, target.path, options)
    const { additions, deletions } = file
    link = file.link
    listed = { path: target.path, oldPath: null, status: 'A', additions, deletions, binary: additions === null && deletions === null, oldMode: null, newMode: null, oldBlob: null, newBlob: null }
  } else {
    const read = await git(subject.cwd, rangeArgs(range, [...LIST_FLAGS, ...whitespace(options)], paths))
    if (read.code !== 0) throw failed(`git ${range.kind}`, read)
    listed = parseDiffList(read.stdout).find((file) => file.path === target.path)
  }
  if (!listed) throw new Error(`${target.path} has no changes in this scope`)
  if (listed.binary) {
    const workTree = range.workTree
    return {
      kind: 'binary',
      path: listed.path,
      oldSize: listed.status === 'A' ? null : await sideSize(context, listed.oldBlob, null, false),
      newSize: listed.status === 'D' ? null : await sideSize(context, listed.newBlob, listed.path, workTree),
    }
  }
  const lines = (listed.additions ?? 0) + (listed.deletions ?? 0)
  if (!options.expand) {
    const generated = await generatedPaths(context, [listed.path], attributeSource(context, range))
    const reason = foldOf({ ...listed, generated: generated.has(listed.path) })
    if (reason !== null) return { kind: 'folded', path: listed.path, reason, lines }
  }
  if (link !== null) return { kind: 'hunks', path: listed.path, oldPath: null, oldMode: null, newMode: '120000', hunks: linkHunks(link), whole: options.whole === true }
  const patchFlags = ['-M', '--patch', ...(options.whole ? [`--unified=${WHOLE_FILE_CONTEXT}`] : []), ...whitespace(options)]
  const args = untracked ? ['diff', '--no-index', ...patchFlags, '--', '/dev/null', target.path] : rangeArgs(range, patchFlags, paths)
  const limit = context.patchMaxBytes ?? PATCH_MAX_BYTES
  const maxBytes = options.expand ? limit : FOLD_BYTES + 1
  const read = await git(subject.cwd, args, { maxBytes })
  if (read.truncated) {
    if (options.expand) throw new Error(`The patch of ${target.path} is larger than ${limit % (1024 * 1024) === 0 ? `${limit / 1024 / 1024} MB` : `${limit} bytes`}`)
    return { kind: 'folded', path: listed.path, reason: 'large', lines }
  }
  if (read.code !== 0 && !(untracked && read.code === 1 && read.stdout !== '')) throw failed(`git ${args[0]!}`, read)
  const patches = parsePatch(read.stdout)
  // A type change (a file became a link or back) comes as two patches of one path: the deletion and the addition.
  const patch = patchOfPath(patches, target.path) ?? patches[0]
  if (patch?.binary) return { kind: 'binary', path: listed.path, oldSize: await sideSize(context, listed.oldBlob, null, false), newSize: await sideSize(context, listed.newBlob, listed.path, range.workTree) }
  return {
    kind: 'hunks',
    path: listed.path,
    oldPath: listed.oldPath,
    oldMode: patch?.oldMode ?? listed.oldMode,
    newMode: patch?.newMode ?? listed.newMode,
    hunks: patch?.hunks ?? [],
    whole: options.whole === true,
  }
}

/** The Ticket's commits: `git log <merge-base>..<head>`, newest first, at most COMMITS_MAX. */
export async function listCommits(context: ChangesContext): Promise<{ base: RepoBase; commits: ChangesCommit[] }> {
  const { subject, git } = context
  const base = await resolveBase(context)
  const read = await git(subject.cwd, ['log', '-z', COMMIT_FORMAT, `--max-count=${COMMITS_MAX}`, `${base.mergeBase}..${subject.head}`, '--'])
  if (read.code !== 0) throw failed('git log', read)
  return { base, commits: parseCommits(read.stdout) }
}

/** How many commits came after the commit `since`, those of merged branches too: `git rev-list --count`, by the `git log` ADR-0110 allows. */
export async function countSince({ subject, git }: ChangesContext, since: string): Promise<number> {
  const read = await git(subject.cwd, ['log', '--format=tformat:.', `${since}..${subject.head}`, '--'])
  if (read.code !== 0) throw failed('git log', read)
  return read.stdout.split('\n').filter((line) => line !== '').length
}

/** The branches Compare against offers: the local ones and those of the remotes, without `<remote>/HEAD`. */
export async function compareBranches(context: ChangesContext): Promise<string[]> {
  const read = await context.git(context.subject.cwd, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes'])
  if (read.code !== 0) return []
  return read.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((ref) => ref !== '' && !ref.endsWith('/HEAD'))
    .map((ref) => ref.replace(/^refs\/(?:heads|remotes)\//u, ''))
    .filter(safeRef)
}
