// The Project's HANDOFF.md and ADRs (docs/adr/NNNN-*.md), read-only (ADR-0002, ADR-0005).
//
// `root` here is the root of the Project's documents: the Project root in Full mode, its Workflow
// folder in Silent mode (ADR-0042; src/main/ipc/docs.ts picks it). Every read goes through
// resolveDocPath: the path is resolved against that root, symlinks included, and must then be
// HANDOFF.md at the root or an ADR file directly in docs/adr of the same root. `docs.read`
// (src/main/ipc/docs.ts) hands out nothing else.
//
// DocsWatcher follows those files with a watch of the root and of the folders they live in only
// (watchRootFolders) and reports a new state after a short quiet period; DocsHub shares one watcher
// per Project between the windows that opened it. Nothing here writes a file: the watch only
// listens, the rest only reads.
//
// The same watch follows the topics of the Product Session folder (ADR-0101; Epic
// worfy-product-session, ticket 05): `docs/product/<topic>/` in Full mode, `<Workflow folder>/product/<topic>/`
// in Silent mode — both under the root watched here. A change of a topic's files reads that topic
// (src/main/product/topic.ts) after the same quiet period and reports it on its own, apart from the
// documents: HANDOFF.md and the ADRs are not read again for it.
import { createHash } from 'node:crypto'
import { readdirSync, realpathSync } from 'node:fs'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import * as nativePath from 'node:path'
import { resolve, sep } from 'node:path'
import { ADR_DIR, ADR_FILE_PATTERN, HANDOFF_FILE, type AdrEntry, type DocsState } from '../../shared/ipc/docs'
import type { ProductTopicChange } from '../../shared/ipc/product'
import { isProductTopicName } from '../../shared/product/paths'
import { accepted, DEFAULT_DOC_HEADINGS, escapeRegExp, OLD_DOC_HEADINGS } from '../../shared/workflow/doc-headings'
import { nodeProductFs, projectFolders, readTopic, type ProductReadOptions, type ProductTopic } from '../product/topic'
import { refTree, resolveSource, type RefGitRunner, type RepoTree, type SourceLayout } from '../workflow/main-ref'
import { cachedLinks, isInside, leadsToRemote, leavesFolder, UNCHECKED, walkLinks, type LinkFs, type PathRules } from '../remote-links'
import { namesTheFolder, notThere, watchWithNode, type NodeWatch } from '../watch-gone'
import { labelled } from '../perf/watchdog'

/** A larger file is refused: HANDOFF and ADRs are short text. */
export const DOC_SIZE_MAX = 1024 * 1024

/** What the watcher knows about a Project's documents. */
export type Docs = Omit<DocsState, 'projectId'>

const ADR_PARTS = ADR_DIR.split('/')

/** What is asked of the file system for a document; each of these follows links. */
export interface DocFs {
  realpath: (path: string) => Promise<string>
  /** The names in a folder. */
  readdir: (dir: string) => Promise<string[]>
  stat: (path: string) => Promise<{ isFile: () => boolean; size: number }>
  /** The text of a file. */
  readFile: (path: string) => Promise<string>
}

const nodeFs: DocFs = { realpath: (path) => realpath(path), readdir: (dir) => readdir(dir), stat: (path) => stat(path), readFile: (path) => readFile(path, 'utf8') }

export interface DocOptions {
  /** The path rules of the platform; path.win32 in tests on any system. */
  paths?: PathRules
  /** lstat and readlink for the links on the way to a document (remote-links.ts); replaced in tests. */
  links?: LinkFs
  /** The calls that follow links; replaced in tests. */
  fs?: DocFs
  /** The label of an ADR's status line, `docs.adr_status_label` of the Profile; `Status` by default. */
  adrStatusLabel?: string
  /**
   * The files of the Project's main branch under the root (docsTreeOf; ADR-0107): HANDOFF.md and the ADRs are read
   * from there, not from the disk. Absent: the disk, as in Silent mode.
   */
  tree?: RepoTree
}

/** `path` (relative to the root) as the parts of a document of the main branch; throws when it is no document. */
function committedDoc(path: string): string {
  const parts = path.split(/[\\/]+/u).filter((part) => part !== '' && part !== '.')
  if (nativePath.isAbsolute(path) || parts.includes('..') || !isDocument(parts)) throw new Error(`${path}: only HANDOFF.md and docs/adr/NNNN-*.md of the Project are read`)
  return parts.join('/')
}

/**
 * The files of the main branch under the documents' root `root` (a Full-mode Project root), limited to HANDOFF.md
 * and docs/adr; null where the documents are read from the disk: Silent mode, a root outside git, a main branch that
 * does not resolve (main-ref.ts, resolveSource).
 */
export async function docsTreeOf(root: string, layout: SourceLayout, git?: RefGitRunner): Promise<RepoTree | null> {
  const source = await resolveSource(root, layout, { details: false, ...(git === undefined ? {} : { git }) })
  return source.kind === 'ref' ? refTree(source, source.rootRel, [HANDOFF_FILE, ADR_DIR], git) : null
}

/** True for HANDOFF.md at the root and for docs/adr/NNNN-*.md; `parts` are the segments of a relative path. */
function isDocument(parts: readonly string[]): boolean {
  if (parts.length === 1) return parts[0] === HANDOFF_FILE
  return parts.length === ADR_PARTS.length + 1 && ADR_PARTS.every((part, index) => parts[index] === part) && ADR_FILE_PATTERN.test(parts.at(-1)!)
}

/**
 * The real file behind `path` (relative to `root`, or absolute) and its path relative to the real
 * root, when it is HANDOFF.md or an ADR of this Project; throws otherwise. Symlinks are resolved
 * first, so `../`, a link that points out of the Project and a link to some other file of it are
 * all refused.
 *
 * On Windows realpath of a path on a share, or of one that goes through a link to a share, makes
 * the system contact that host and hand it the user's NTLM credentials (worfy-windows tickets 18
 * and 19). So a UNC or device path outside the root is refused by its text, before anything is
 * asked of the file system; and the links on the way to any other path are read before realpath
 * (remote-links.ts): one that leads to such a host is refused as outside the Project, one that
 * cannot be read as a path that could not be checked. A Project that is itself on a share reads its
 * documents there as before.
 */
export async function resolveDocPath(root: string, path: string, options: DocOptions = {}): Promise<{ real: string; rel: string }> {
  const paths = options.paths ?? nativePath
  const fs = options.fs ?? nodeFs
  const lexical = paths.resolve(root, path)
  // path.win32.resolve gives every UNC and device form a leading `\\`.
  if (paths.sep === '\\' && lexical.startsWith('\\\\') && !isInside(paths.resolve(root), lexical, paths)) throw new Error(`${path} is outside the Project`)
  const base = await fs.realpath(root)
  const verdict = await walkLinks(lexical, [root, base], { paths, links: options.links })
  if (verdict === 'remote') throw new Error(`${path} is outside the Project`)
  if (verdict === 'unchecked') throw new Error(`${path} ${UNCHECKED}`)
  const real = await fs.realpath(lexical).catch(() => null)
  if (real === null) {
    if (leavesFolder(paths.relative(root, lexical), paths) && leavesFolder(paths.relative(base, lexical), paths)) throw new Error(`${path} is outside the Project`)
    throw new Error(`${path} does not exist`)
  }
  const rel = paths.relative(base, real)
  if (rel === '' || leavesFolder(rel, paths)) throw new Error(`${path} is outside the Project`)
  const parts = rel.split(paths.sep)
  if (!isDocument(parts)) throw new Error(`${path}: only HANDOFF.md and docs/adr/NNNN-*.md of the Project are read`)
  return { real, rel: parts.join('/') }
}

/** The text of HANDOFF.md or an ADR; `path` in the answer is the real file relative to the root. */
export async function readDoc(root: string, path: string, options: DocOptions = {}): Promise<{ path: string; text: string }> {
  if (options.tree) {
    // A path of the commit: checked by its text, as no link of the disk is on the way to it.
    const rel = committedDoc(path)
    const text = (await options.tree.texts([rel], DOC_SIZE_MAX)).get(rel)
    if (text === undefined) throw new Error(`${path} does not exist in the main branch, or is larger than ${DOC_SIZE_MAX} bytes`)
    return { path: rel, text }
  }
  const fs = options.fs ?? nodeFs
  const { real, rel } = await resolveDocPath(root, path, options)
  const info = await fs.stat(real)
  if (!info.isFile()) throw new Error(`${path} is not a file`)
  if (info.size > DOC_SIZE_MAX) throw new Error(`${path} is larger than ${DOC_SIZE_MAX} bytes`)
  return { path: rel, text: await fs.readFile(real) }
}

/** Changes with the content; the renderer reads the text again when it does. */
export function versionOf(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16)
}

/** How many lines from the top the status line is looked for (it is the second line in this repository's ADRs). */
const STATUS_LINES = 20

/**
 * Number, title (first `# ` heading) and status (`<label>: …`, the label `Status` unless the Profile
 * names another) of an ADR file.
 */
export function parseAdr(fileName: string, text: string, label: string = DEFAULT_DOC_HEADINGS.adrStatusLabel): Omit<AdrEntry, 'path' | 'version'> {
  const number = ADR_FILE_PATTERN.exec(fileName)?.[1]
  if (number === undefined) throw new Error(`${fileName} is not an ADR file name`)
  const title = /^#[ \t]+(.+?)[ \t#]*$/m.exec(text)?.[1]?.trim()
  const head = text.split('\n', STATUS_LINES).join('\n')
  const labels = accepted(label.trim() || DEFAULT_DOC_HEADINGS.adrStatusLabel, OLD_DOC_HEADINGS.adrStatusLabel).map(escapeRegExp).join('|')
  const status = new RegExp(`(?:${labels})[ \\t]*:[ \\t]*(.+?)\\.?[ \\t]*$`, 'imu').exec(head)?.[1]?.trim()
  return { number, title: title || fileName, status: status || null }
}

/**
 * HANDOFF.md and the ADRs of the Project at `root`, as they are now. Files that cannot be read are
 * left out, and so is all that lies behind a link to a share (resolveDocPath): the folder of the
 * ADRs is not listed when the way to it leads there.
 */
export async function readDocs(root: string, options: DocOptions = {}): Promise<Docs> {
  if (options.tree) return readCommittedDocs(options.tree, options.adrStatusLabel)
  const paths = options.paths ?? nativePath
  const fs = options.fs ?? nodeFs
  const handoffText = await readDoc(root, HANDOFF_FILE, options).then(
    (doc) => doc.text,
    () => null,
  )
  const adrDir = paths.join(root, ...ADR_PARTS)
  // Off Windows there is no share to lead to, and no call is added to those there were.
  let away = false
  if (paths.sep === '\\') {
    const base = await fs.realpath(root).catch(() => null)
    // A root that cannot be resolved has no documents: nothing more is asked about it.
    away = base === null || (await leadsToRemote(adrDir, [root, base], { paths, links: options.links }))
  }
  const names = away ? [] : await fs.readdir(adrDir).catch(() => [] as string[])
  const adrs = await Promise.all(
    names
      .filter((name) => ADR_FILE_PATTERN.test(name))
      .map(async (name): Promise<AdrEntry | null> => {
        const path = `${ADR_DIR}/${name}`
        try {
          const { text } = await readDoc(root, path, options)
          return { path, ...parseAdr(name, text, options.adrStatusLabel), version: versionOf(text) }
        } catch {
          return null
        }
      }),
  )
  return {
    handoff: handoffText === null ? null : { path: HANDOFF_FILE, version: versionOf(handoffText) },
    adrs: adrs.filter((adr): adr is AdrEntry => adr !== null).sort((a, b) => a.number.localeCompare(b.number) || a.path.localeCompare(b.path)),
  }
}

/** HANDOFF.md and the ADRs of a commit of the main branch: the list and the texts in one `git cat-file --batch`. */
async function readCommittedDocs(tree: RepoTree, label: string | undefined): Promise<Docs> {
  const names = (await tree.names(ADR_DIR)).filter((name) => ADR_FILE_PATTERN.test(name))
  const texts = await tree.texts([HANDOFF_FILE, ...names.map((name) => `${ADR_DIR}/${name}`)], DOC_SIZE_MAX)
  const handoff = texts.get(HANDOFF_FILE)
  const adrs: AdrEntry[] = []
  for (const name of names) {
    const path = `${ADR_DIR}/${name}`
    const text = texts.get(path)
    if (text !== undefined) adrs.push({ path, ...parseAdr(name, text, label), version: versionOf(text) })
  }
  return {
    handoff: handoff === undefined ? null : { path: HANDOFF_FILE, version: versionOf(handoff) },
    adrs: adrs.sort((a, b) => a.number.localeCompare(b.number) || a.path.localeCompare(b.path)),
  }
}

/** True for a path (relative to the root) whose change may change HANDOFF.md or the ADR list. */
function isWatchedPath(filename: string): boolean {
  const parts = filename.split(sep)
  if (parts[0] === HANDOFF_FILE) return parts.length === 1
  // docs/ and docs/adr/ themselves (created, removed, renamed) and the files directly in docs/adr/.
  return parts.length <= ADR_PARTS.length + 1 && parts.every((part, index) => index >= ADR_PARTS.length || part === ADR_PARTS[index])
}

/**
 * What a path of an event (relative to the root, in `parts`) is to the Product Session folder `dir`
 * (its segments under the root): a topic, by the name of its folder; `folder` for that folder itself
 * or a folder above it, whose change may have taken every topic away or brought it back; null for
 * any other path, the critic's reviews and a name that is no topic name included.
 */
export function productPathOf(parts: readonly string[], dir: readonly string[]): { topic: string } | 'folder' | null {
  if (parts.length <= dir.length) return parts.every((part, index) => part === dir[index]) ? 'folder' : null
  if (!dir.every((part, index) => parts[index] === part)) return null
  const name = parts[dir.length]!
  return isProductTopicName(name) ? { topic: name } : null
}

/**
 * The topic `name` of the Product Session folder `dir` (segments under `root`) as it reads now, or
 * null when its folder is not there. On Windows a way to it through a link to another host is
 * treated as not there, as the documents are (readDocs): reading it would hand that host the user's
 * credentials (worfy-windows tickets 18 and 19). Each file and folder inside the topic is checked the
 * same way before it is read (readTopic; worfy-polish ticket 146).
 */
export async function readProductTopic(root: string, dir: readonly string[], name: string, options: ProductReadOptions = {}): Promise<ProductTopic | null> {
  if (!isProductTopicName(name)) throw new Error(`not a Product Session topic name: ${JSON.stringify(name)}`)
  const paths = options.paths ?? nativePath
  const fs = options.fs ?? nodeProductFs
  // The walks of the folder and of each file share their first segments: each link is asked about once.
  const links = cachedLinks(options.links)
  const folder = paths.join(root, ...dir, name)
  const allowed = await projectFolders(root, { paths, fs })
  if (allowed === null || (await leadsToRemote(folder, allowed, { paths, links }))) return null
  return (await fs.isFolder(folder)) ? readTopic(folder, { paths, links, fs, allowed }) : null
}

/** When the reads after the start run, in ms (see DocsWatcher.watch). */
export const SETTLE_READS_MS: readonly number[] = [100, 400, 1000]

const sameDocs = (a: Docs, b: Docs): boolean => JSON.stringify(a) === JSON.stringify(b)

/** The first line of an error's message, for `readError`. */
function firstLine(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.split(/\r?\n/u).find((line) => line.trim() !== '')?.trim() ?? 'unknown error'
}

/**
 * A watch of the root with everything below it that the documents can be in; `close` ends it. `folders` names the
 * folders at the top of the root the documents live in (`docs`, the first folder of the Product Session folder): a
 * change anywhere else below the root may go unheard, a change of a name at the top may not.
 */
export type WatchRoot = (root: string, onEvent: (filename: string | null) => void, onError: (error: unknown) => void, folders: readonly string[]) => { close: () => void }

/**
 * Folders at the top of a Project's root that are never watched, even when asked for (worfy-perf ticket 08): the
 * dependencies, git's own files and the build. `pnpm install`, git and a build write thousands of files a second there.
 * Names are compared without case: on the disks of Windows and macOS `Node_Modules` is the same folder as
 * `node_modules`. `folders` is compared with its case: a document is read only from `docs` spelled so (resolveDocPath
 * checks the real path by isDocument), so a folder `Docs` holds no document and is not watched.
 */
export const SKIPPED_FOLDERS: readonly string[] = ['node_modules', '.git', 'out']

const skipped = (name: string): boolean => SKIPPED_FOLDERS.includes(name.toLowerCase())

/** An entry at the top of the root: its name on the disk, and whether it is a folder (a link to one is not). */
export interface TopEntry {
  name: string
  folder: boolean
}

export interface FoldersWatchOptions {
  /** The watch of one folder by the system; replaced in tests. */
  watch?: NodeWatch
  /** The entries at the top of the root as they are now; replaced in tests. */
  list?: (root: string) => readonly TopEntry[]
  /** The path rules of the system; path.win32 in tests on any system. */
  paths?: Pick<typeof nativePath, 'join' | 'sep' | 'isAbsolute'>
  /** When a folder that appears at the top is reported again, in ms after its watch is made (default SETTLE_READS_MS). */
  settleMs?: readonly number[]
}

const listTop = (root: string): TopEntry[] => readdirSync(root, { withFileTypes: true }).map((entry) => ({ name: entry.name, folder: entry.isDirectory() }))

/**
 * The watch of the root the docs watch uses (worfy-perf ticket 08): a watch of the root itself, not recursive, and a
 * recursive watch of each of `folders` that is a folder at its top. Nothing else below the root is watched, so the
 * events of node_modules, .git and out — and of src/ and the rest, where an agent writes — never reach JavaScript. The
 * events come named under the root, as one recursive watch of the root names them, so DocsWatcher reads them as before.
 *
 * Why not one recursive watch of each folder at the top except the skipped ones: on macOS libuv keeps one FSEvents
 * stream for all the watches of the process, and closing any of them rebuilds it and waits for that on the main thread,
 * some 3 ms a watch (measured for the ticket: 21 watches closed in 50 to 100 ms, 61 in 190 to 320 ms). The documents
 * live in one or two folders at the top; the rest of the tree is not worth those watches.
 *
 * - The watch of the root sees what comes and goes at the top. A name that came or went (not a mere `change`) looks at
 *   the top again: a folder of `folders` that appears gets its watch, one gone loses it. The name of the watch is the
 *   one the disk gives, so a folder renamed only in case (`Docs` to `docs`) gets a new watch under its new name. A link
 *   to a folder is not watched, as one recursive watch did not follow it either.
 * - A new folder is reported once more at each of `settleMs`: the stream of its watch starts a moment after the watch
 *   is made (FSEvents on macOS, the walk of Node's recursive watch on Linux), and a file written in that moment is
 *   picked up by the read those reports ask for.
 * - A folder at the top that is not watched: on macOS (FSEvents) and Linux (inotify) nothing of it reaches JavaScript,
 *   libuv drops an event below the top of a watch that is not recursive. On Windows the watch of the root reports a
 *   `change` of such a folder when an entry is made or removed directly in it (the folder's write time). That event is
 *   dropped here at once: by its name for a skipped folder, by the last look at the top for any other. Writes deeper
 *   in the folder give no event.
 * - A folder at the top that is removed: on Windows its watch names it by its `\\?\` path without end (watch-gone.ts),
 *   on Linux by '' (Node has closed that watch): the watch is closed. On macOS it names it by its last name, and the
 *   watch, which follows the path, is kept while the folder is there. Each looks at the top again and comes out as the
 *   folder's name under the root. The root's own events may have been handled with the folder already made again
 *   under the same name, which kept the old watch: this look gives the new folder its watch.
 * - A watch of a folder that cannot be made for another reason than its absence is said once and left out.
 */
export function watchRootFolders(options: FoldersWatchOptions = {}): WatchRoot {
  const watch = options.watch ?? watchWithNode
  const list = options.list ?? listTop
  const paths = options.paths ?? nativePath
  const settleMs = options.settleMs ?? SETTLE_READS_MS
  return (root, onEvent, onError, folders) => {
    const wanted = new Set(folders.filter((name) => !skipped(name)))
    let closed = false
    const below = new Map<string, { close: () => void }>()
    /** The folders at the top that are not watched, as the last look found them. */
    let others = new Set<string>()
    const timers = new Set<ReturnType<typeof setTimeout>>()
    const said = new Set<string>()
    const report = (name: string | null): void => {
      if (!closed) onEvent(name)
    }
    const unwatch = (name: string): void => {
      below.get(name)?.close()
      below.delete(name)
    }
    const watchBelow = (name: string): boolean => {
      const mine: { handle: { close: () => void } | null } = { handle: null }
      try {
        mine.handle = watch(
          paths.join(root, name),
          true,
          (event) => {
            if (closed || below.get(name) !== mine.handle) return
            if (event === null) return report(null)
            // The folder itself, gone: on Windows by a full path, without end; on Linux by '', the watch closed by Node; on
            // macOS by its last name, from a watch that follows the path. The top is looked at again: the root's events
            // may have been handled with the folder already made again, and then the new folder needs a watch of its own.
            const gone = namesTheFolder(event, paths.isAbsolute) || event === ''
            if (gone || event === name) {
              if (gone) unwatch(name)
              lookAgain()
              return report(name)
            }
            report(`${name}${paths.sep}${event}`)
          },
          (error) => {
            if (!closed && below.get(name) === mine.handle) onError(error)
          },
        )
      } catch (error) {
        if (!notThere(error) && !said.has(name)) {
          said.add(name)
          console.error(`[docs] cannot watch ${paths.join(root, name)}: changes below it are not followed`, error)
        }
        return false
      }
      below.set(name, mine.handle)
      return true
    }
    /** Watches each folder of `folders` at the top, and only those; `settle` reports a new one again later. */
    const look = (settle: boolean): void => {
      const now = new Set<string>()
      const rest = new Set<string>()
      for (const entry of list(root)) if (entry.folder) (wanted.has(entry.name) ? now : rest).add(entry.name)
      others = rest
      for (const name of [...below.keys()]) if (!now.has(name)) unwatch(name)
      for (const name of now) {
        if (below.has(name) || !watchBelow(name) || !settle) continue
        for (const delay of settleMs) {
          const timer = setTimeout(() => {
            timers.delete(timer)
            if (below.has(name)) report(name)
          }, delay)
          timers.add(timer)
        }
      }
    }
    const lookAgain = (): void => {
      try {
        look(true)
      } catch (error) {
        // The root is gone (DocsWatcher hears of it from the same event) or cannot be listed now: no folder below it is
        // watched until a later event lists it.
        if (!notThere(error)) console.error(`[docs] cannot list ${root}: its folders are looked at again at its next change`, error)
        for (const name of [...below.keys()]) unwatch(name)
        others = new Set()
      }
    }
    const top = watch(
      root,
      false,
      (event, kind) => {
        if (closed) return
        if (event === null) {
          lookAgain()
          return report(null)
        }
        // The root itself, gone (Windows).
        if (namesTheFolder(event, paths.isAbsolute)) return report(event)
        if (skipped(event) || (kind === 'change' && others.has(event))) return
        if (kind !== 'change') lookAgain()
        report(event)
      },
      (error) => {
        if (!closed) onError(error)
      },
    )
    const close = (): void => {
      closed = true
      top.close()
      for (const name of [...below.keys()]) unwatch(name)
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
    }
    try {
      look(false)
    } catch (error) {
      close()
      throw error
    }
    return { close }
  }
}

// The default watch of the root (FSEvents on macOS).
const watchRootWithNode: WatchRoot = watchRootFolders()

const isFolder = (path: string): Promise<boolean> =>
  stat(path).then(
    (stats) => stats.isDirectory(),
    () => false,
  )

/**
 * The last name of a folder as the system gives it in the events of its watch: that of its real
 * path, a symlink followed and the case of the disk (`…/link` to `…/realproj` gives `realproj`,
 * `…/project` of the folder `Project` gives `Project`). The name as written when there is no real
 * path to take.
 */
function nameOnDisk(folder: string): string {
  try {
    return nativePath.basename(realpathSync.native(folder))
  } catch {
    return nativePath.basename(folder)
  }
}

/** The time between two looks for a root that is gone. */
export const ROOT_RETRY_MS = 2000

/** The wait before a failed read of the documents is tried again, doubled after each failure in a row up to the most. */
export const READ_RETRY_FIRST_MS = 2000
export const READ_RETRY_MAX_MS = 60_000

export interface DocsWatchOptions {
  root: string
  /** The label of an ADR's status line, as the Project's Profile names it (readDocs). */
  adrStatusLabel?: string
  /** Quiet period after the last file event before a read (default 50 ms). */
  debounceMs?: number
  /** Called with the new state after every read that changed something. */
  onChange: (docs: Docs) => void
  /** The watch of the root (watchRootFolders of the system); replaced in tests. */
  watch?: WatchRoot
  /** Whether the name an event carries is a full path; path.win32's rule in tests on any system. */
  isAbsolute?: (filename: string) => boolean
  /** Whether the root is a folder now; replaced in tests. */
  rootThere?: (root: string) => Promise<boolean>
  /**
   * The time between two looks for a root that is gone (default ROOT_RETRY_MS), and the first wait before a failed read
   * from the main branch is tried again (default READ_RETRY_FIRST_MS).
   */
  retryMs?: number
  /** When the reads after each start of the watch run, in ms from that start (default SETTLE_READS_MS). */
  settleReadsMs?: readonly number[]
  /** Whether an `error` of the watch means it is dead (default errorEndsWatch of this system). */
  errorEnds?: boolean
  /**
   * The Product Session folder as segments under the root (`docs`, `product` in Full mode; `product`
   * in Silent mode); without it no topic is followed.
   */
  productDir?: readonly string[]
  /** Called with a topic whose read gave another state than the read before; null when its folder is not there. */
  onTopic?: (name: string, topic: ProductTopic | null) => void
  /** The read of a topic (readProductTopic); replaced in tests. */
  readTopic?: (root: string, dir: readonly string[], name: string) => Promise<ProductTopic | null>
  /** Where HANDOFF.md and the ADRs are read from (ADR-0107); the disk without it. */
  source?: DocsTreeSource
}

/**
 * The main branch the documents are read from (ADR-0107): `tree` gives the files of its commit now (docsTreeOf), null
 * when they are read from the disk; `onMoved` calls back when that branch moves (main-ref.ts, onMainRefMoved), and its
 * answer stops that.
 */
export interface DocsTreeSource {
  tree: () => Promise<RepoTree | null>
  onMoved: (listener: () => void) => () => void
}

/** The reads of one Product Session topic: one at a time, in order, after a quiet period. */
interface TopicReads {
  timer: ReturnType<typeof setTimeout> | null
  /** The read queued and not begun yet: whoever asks meanwhile gets its answer. */
  queued: Promise<ProductTopic | null> | null
  /** The end of the last read queued; the next one starts after it. */
  tail: Promise<unknown>
  /** What the last read gave, as JSON; undefined before the first one. */
  last: string | undefined
}

/**
 * Whether an `error` of the recursive fs.watch on `platform` means the watch is dead. On macOS and
 * Windows Node closes the one handle before it reports the error. On Linux Node 24 makes the
 * recursive watch in JavaScript, one inotify watch per folder: it reports the failure of one
 * folder (a readdir or a watch that failed) and the others go on. There the watch is kept and the
 * error only logged, as before worfy-windows ticket 36; closing it would make it anew, with a full
 * walk of the tree, every ROOT_RETRY_MS.
 */
export function errorEndsWatch(platform: NodeJS.Platform): boolean {
  return platform !== 'linux'
}

/**
 * Watches one Project's documents. Create with `DocsWatcher.start`, stop with `close`.
 *
 * A root that is removed (worfy-windows ticket 27): Windows neither closes the watch nor reports
 * an error — it sends an endless run of events that name the folder itself by its `\\?\` path,
 * some 87 000 to 147 000 a second on the owner's PC (261 206 and 441 116 in 3 s in two probes), a
 * whole processor core (watch-gone.ts). The watch is closed at the first of them, the documents are
 * read once more (they read as gone), and the root is looked for every ROOT_RETRY_MS: when it is a
 * folder again it is watched again and read. A watch that fails on macOS or Windows (worfy-windows
 * ticket 36) is dead — Node closes its handle before it reports the error — and is met the same
 * way, with the error in the log once per run of failures (errorEndsWatch).
 *
 * On macOS (worfy-windows ticket 38) the watch of a root that is removed or renamed neither closes
 * nor fails, and sends one event, named by the last name of the root's real path (nameOnDisk):
 * not a full path, so the watch is kept. That name asks for a read, which finds no documents.
 * FSEvents follows the path, not the folder: the same watch tells of a root made again or renamed
 * back by the same name, and that read finds them again; the folder renamed away is not followed.
 * A file directly under the root with the root's own name gives the same name: one read more, sent
 * nowhere when nothing changed.
 * A parent of the root removed or renamed, and renamed back, gives no event at all (measured):
 * the documents stay as they were read.
 *
 * On Linux (read in the sources of Node 24, not run) a root that is removed comes as one event
 * named '' and Node's recursive watch closes its inner watches itself, with neither `close` nor
 * `error`: the documents stay as they were read and the root is not waited for. worfy has no
 * Linux build (ADR-0054), so nothing is done about it.
 */
export class DocsWatcher {
  private docs: Docs | null = null
  private watcher: { close: () => void } | null = null
  private retry: ReturnType<typeof setTimeout> | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private readonly settle: ReturnType<typeof setTimeout>[] = []
  private running: Promise<void> | null = null
  private pending = false
  private closed = false
  /**
   * Whether the watch is failing — it could not be made, or it failed — and that has been said.
   * Cleared once a watch has worked: it delivered an event, or it lasted a retry period.
   */
  private failing = false

  /** The label of the ADRs' status line every read uses: the Profile's, changed by `relabel`. */
  private label: string | undefined

  /**
   * The Product Session topics known to this watcher — a change came for them, or they were asked
   * for (`topic`) — with their reads. A change of the folder itself reads each of them again.
   */
  private readonly topics = new Map<string, TopicReads>

  private constructor(private readonly options: DocsWatchOptions) {
    this.label = options.adrStatusLabel
  }

  /**
   * Whether the root was not there at the start (see `start`): nothing is watched or read, and no timer runs. The hub
   * starts another watcher in its place once the root is found (`DocsHub`).
   */
  absent = false

  /** Stops following the moves of the main branch. */
  private unfollow: () => void = () => undefined

  /** Whether the documents stand at no read yet: the first read failed (see `start`), and none has worked since. */
  private unread = false
  /** The next try of a read that failed (retryRead), and how many reads in a row have failed. */
  private readRetry: ReturnType<typeof setTimeout> | null = null
  private readFailures = 0

  /**
   * Starts watching, then reads; resolves once the first read is done. No `onChange` before that.
   *
   * A first read from the main branch that fails (git could not read it) does not fail the start: the watcher starts
   * with no documents (`read` false) and reads again — after a growing wait (retryRead) and at once when the main
   * branch moves — and the first read that works goes to `onChange`. Otherwise the Project's documents would not be
   * watched until something opened them anew (src/main/ipc/docs.ts, keepActive: until another Project is active).
   *
   * A root that is not there (a disk not mounted yet) does not fail the start either: the watcher stands with no
   * documents (`read` false) and is `absent`. It does not look for the root: the workflow watcher does, and tells
   * (src/main/ipc/docs.ts, followFolder).
   */
  static async start(options: DocsWatchOptions): Promise<DocsWatcher> {
    const watcher = new DocsWatcher({ ...options, root: resolve(options.root) })
    try {
      try {
        watcher.watch()
      } catch (error) {
        if (!notThere(error)) throw error
        watcher.docs = { handoff: null, adrs: [], readError: `the folder ${watcher.options.root} is not there` }
        watcher.unread = true
        watcher.absent = true
        return watcher
      }
      // The main branch moves in .git, which the watch of the root does not follow (ADR-0107).
      if (options.source) watcher.unfollow = options.source.onMoved(() => watcher.schedule())
      try {
        watcher.docs = await readDocs(watcher.options.root, await watcher.readOptions())
      } catch (error) {
        // A read of the disk leaves unreadable files out instead of throwing: only the main branch fails here.
        if (!options.source) throw error
        console.error(`[docs] could not read the documents of ${watcher.options.root} from the main branch; read again later`, error)
        watcher.docs = { handoff: null, adrs: [], readError: firstLine(error) }
        watcher.unread = true
        watcher.retryRead()
      }
    } catch (error) {
      await watcher.close()
      throw error
    }
    return watcher
  }

  /**
   * Whether `current` is a read of the documents, not the stand-in of a first read that failed (see `start`): no
   * documents, and the reason in `readError`.
   */
  get read(): boolean {
    return !this.unread
  }

  /**
   * A read failed: tries again after READ_RETRY_FIRST_MS (the watcher's `retryMs` when given), and after twice as long
   * at each try that fails again, never longer than READ_RETRY_MAX_MS. A move of the main branch reads at once meanwhile.
   */
  private retryRead(): void {
    // A read that fails while a try waits (the reads after the start, a move) neither moves that try nor lengthens the next.
    if (this.closed || this.readRetry) return
    this.readFailures += 1
    const first = this.options.retryMs ?? READ_RETRY_FIRST_MS
    const delay = Math.min(first * 2 ** (this.readFailures - 1), READ_RETRY_MAX_MS)
    this.readRetry = setTimeout(() => {
      this.readRetry = null
      this.request()
    }, delay)
  }

  /** A read worked: no more tries, and the next failure waits the first time again. */
  private readWorked(): void {
    this.readFailures = 0
    if (this.readRetry) clearTimeout(this.readRetry)
    this.readRetry = null
  }

  /**
   * The options of a read: the label, and the commit of the main branch when the documents are read from it. A source
   * that fails throws: the read fails and the documents last read stay, never the folder's disk in their place. When
   * the main branch does not resolve, the source itself says so (null) and the disk is read, as the Epic list does,
   * whose "As of" line names the reason (main-ref.ts, sourceView).
   */
  private async readOptions(): Promise<DocOptions> {
    const tree = this.options.source ? await this.options.source.tree() : null
    return { ...(this.label === undefined ? {} : { adrStatusLabel: this.label }), ...(tree === null ? {} : { tree }) }
  }

  /**
   * Takes the Profile's label of the ADRs' status line; another one than before reads the documents
   * again (`onChange` when that changes them) and resolves after that read. The same one reads nothing.
   */
  async relabel(adrStatusLabel: string | undefined): Promise<void> {
    if (adrStatusLabel === this.label || this.closed) return
    this.label = adrStatusLabel
    // No folder to read: "no documents" would be reported as a read.
    if (this.absent) return
    this.request()
    await this.running
  }

  get current(): Docs {
    if (!this.docs) throw new Error('docs: the watcher has not read the Project yet')
    return this.docs
  }

  async close(): Promise<void> {
    this.closed = true
    this.unfollow()
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    for (const timer of this.settle) clearTimeout(timer)
    if (this.retry) clearTimeout(this.retry)
    this.retry = null
    if (this.readRetry) clearTimeout(this.readRetry)
    this.readRetry = null
    for (const reads of this.topics.values()) if (reads.timer) clearTimeout(reads.timer)
    this.watcher?.close()
    this.watcher = null
    if (this.running) await this.running
    await Promise.all([...this.topics.values()].map((reads) => reads.tail))
  }

  /**
   * The Product Session topic `name` as it reads now, null when its folder is not there. The read
   * takes its turn after the reads of that topic already asked for, so its answer is never older than
   * a state `onTopic` gave before it; a state it finds changed goes to `onTopic` too. From now on the
   * topic is known: a change of the Product Session folder itself reads it again.
   */
  topic(name: string): Promise<ProductTopic | null> {
    if (!isProductTopicName(name)) return Promise.reject(new Error(`not a Product Session topic name: ${JSON.stringify(name)}`))
    if (this.options.productDir === undefined) return Promise.reject(new Error('docs: this watcher follows no Product Session folder'))
    return this.readTopicInTurn(name)
  }

  /**
   * Takes over the topics that `before`, the watcher this one stands in for, knew, with what was last reported of them,
   * and reads each again: a topic that changed while neither watched goes to `onTopic`.
   */
  takeTopics(before: DocsWatcher): void {
    if (this.options.productDir === undefined) return
    for (const [name, { last }] of before.topics) {
      this.topicReads(name).last ??= last
      if (!this.absent) this.scheduleTopic(name)
    }
  }

  private topicReads(name: string): TopicReads {
    let reads = this.topics.get(name)
    if (!reads) this.topics.set(name, (reads = { timer: null, queued: null, tail: Promise.resolve(), last: undefined }))
    return reads
  }

  /** Reads the topic after a quiet period: a run of events gives one read, after the last of them. */
  private scheduleTopic(name: string): void {
    if (this.closed) return
    const reads = this.topicReads(name)
    if (reads.timer) clearTimeout(reads.timer)
    reads.timer = setTimeout(() => {
      reads.timer = null
      this.readTopicInTurn(name).catch((error: unknown) => console.error(`[docs] could not read the Product Session topic ${name}`, error))
    }, this.options.debounceMs ?? 50)
  }

  /** Reads every known topic again: the Product Session folder, or a folder above it, changed. */
  private scheduleTopics(): void {
    for (const name of this.topics.keys()) this.scheduleTopic(name)
  }

  private readTopicInTurn(name: string): Promise<ProductTopic | null> {
    const reads = this.topicReads(name)
    if (reads.queued) return reads.queued
    const dir = this.options.productDir ?? []
    const queued = reads.tail.then(async () => {
      // Begun: a change from now on needs a read of its own.
      reads.queued = null
      const topic = await (this.options.readTopic ?? readProductTopic)(this.options.root, dir, name)
      const seen = JSON.stringify(topic)
      if (this.closed || seen === reads.last) return topic
      // Nothing there, and nothing was ever reported for this name: a plain file directly in the
      // Product Session folder (`notes.md`), or a folder gone before its first read. Not a topic that went away.
      const unseen = topic === null && reads.last === undefined
      reads.last = seen
      if (unseen) return topic
      try {
        this.options.onTopic?.(name, topic)
      } catch (error) {
        console.error(`[docs] could not report the Product Session topic ${name}`, error)
      }
      return topic
    })
    reads.queued = queued
    reads.tail = queued.catch(() => undefined)
    return queued
  }

  /** The folders at the top of the root the documents live in: `docs` (the ADRs) and the first folder of the Product Session folder. */
  private folders(): string[] {
    const product = this.options.productDir?.[0]
    return product === undefined || product === ADR_PARTS[0] ? [ADR_PARTS[0]!] : [ADR_PARTS[0]!, product]
  }

  private watch(): void {
    const { root } = this.options
    const full = this.options.isAbsolute ?? nativePath.isAbsolute
    const mine: { handle: { close: () => void } | null } = { handle: null }
    // On macOS the root itself, removed, renamed away, made again or renamed back, comes as one
    // event named by its last name on the disk (see the header of DocsWatcher).
    const itself = nameOnDisk(root)
    // Events for any other path of the repository are dropped by name here, before any read; those of
    // node_modules, .git, out and the rest of the tree do not come at all (watchRootFolders).
    mine.handle = (this.options.watch ?? watchRootWithNode)(
      root,
      labelled('watch:docs', (filename: string | null) => {
        // A watch that was closed may still have events on the way.
        if (this.watcher !== mine.handle) return
        this.failing = false
        // A name under the root is not a full path: this one names the root itself, which is gone.
        if (namesTheFolder(filename, full)) return this.lost()
        if (filename === null || filename === itself) {
          this.schedule()
          return this.scheduleTopics()
        }
        if (isWatchedPath(filename)) this.schedule()
        const product = this.options.productDir === undefined ? null : productPathOf(filename.split(sep), this.options.productDir)
        if (product === 'folder') this.scheduleTopics()
        else if (product !== null) this.scheduleTopic(product.topic)
      }),
      (error) => {
        if (this.watcher !== mine.handle) return
        if (!(this.options.errorEnds ?? errorEndsWatch(process.platform))) return console.error(`[docs] the watch of ${root} reported an error; it goes on`, error)
        // Node has closed the handle before it says this: nothing more comes from this watch.
        this.fail(`[docs] the watch of ${root} failed: its documents are not followed until it is made anew`, error)
        this.drop()
      },
      this.folders(),
    )
    this.watcher = mine.handle
    // The event stream starts a moment after watch() returns, and a change in that moment is not
    // reported. A few reads after the start pick such a change up; each one sends nothing unless
    // something changed.
    for (const delay of this.options.settleReadsMs ?? SETTLE_READS_MS)
      this.settle.push(
        setTimeout(() => {
          this.request()
          this.scheduleTopics()
        }, delay),
      )
    // A watch that lasts a retry period has worked: a failure after that is a new one, and said.
    this.settle.push(
      setTimeout(() => {
        if (this.watcher === mine.handle) this.failing = false
      }, this.retryMs()),
    )
  }

  /** Says a failure of the watch, once per run of failures. */
  private fail(line: string, error: unknown): void {
    if (this.failing) return
    this.failing = true
    console.error(line, error)
  }

  private retryMs(): number {
    return this.options.retryMs ?? ROOT_RETRY_MS
  }

  /** The root is gone: its watch is closed, its documents are read as they are now, and it is waited for. */
  private lost(): void {
    console.warn(`[docs] the folder ${this.options.root} is gone: its documents are not watched until it is back`)
    this.drop()
  }

  /** Closes the watch of the root, reads the documents as they are now, and waits for the root. */
  private drop(): void {
    this.watcher?.close()
    this.watcher = null
    for (const timer of this.settle.splice(0)) clearTimeout(timer)
    this.request()
    this.scheduleTopics()
    this.waitForRoot()
  }

  /** Looks for the root in a while; watches it, and so reads it, when it is a folder again. */
  private waitForRoot(): void {
    if (this.closed) return
    this.retry = setTimeout(() => {
      this.retry = null
      void (this.options.rootThere ?? isFolder)(this.options.root)
        .catch(() => false)
        .then((there) => {
          if (this.closed) return
          if (!there) return this.waitForRoot()
          try {
            // With the reads that follow every start of the watch: nothing tells of what was
            // written before it began.
            this.watch()
          } catch (error) {
            // Gone again between the look and the watch; or a folder that cannot be watched now
            // (too many handles open, no access), said once. Its documents are read at every look
            // meanwhile: they are on the disk, and must not stay "gone" until the watch is made.
            if (!notThere(error)) this.fail(`[docs] cannot watch ${this.options.root}: its documents are not followed until it can be`, error)
            this.request()
            this.scheduleTopics()
            this.waitForRoot()
          }
        })
    }, this.retryMs())
  }

  private schedule(): void {
    if (this.closed) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      this.request()
    }, this.options.debounceMs ?? 50)
  }

  /** Starts a read, or asks for one more after the read in progress. */
  private request(): void {
    if (this.running) {
      this.pending = true
      return
    }
    this.running = this.loop().finally(() => {
      this.running = null
    })
  }

  private async loop(): Promise<void> {
    do {
      this.pending = false
      let next: Docs
      try {
        next = await readDocs(this.options.root, await this.readOptions())
      } catch (error) {
        // readDocs leaves unreadable files out instead of throwing; a throw is the main branch that could not be read:
        // the documents last read stay, and the read is tried again (retryRead). Said once per run of failures.
        if (this.readFailures === 0) console.error('[docs] read failed', error)
        this.retryRead()
        continue
      }
      this.readWorked()
      if (this.closed) return
      // Before the end of `start` its own first read sets the documents; a read that is no read yet is replaced.
      if (this.docs === null || (!this.unread && sameDocs(this.docs, next))) continue
      this.docs = next
      this.unread = false
      try {
        this.options.onChange(next)
      } catch (error) {
        console.error('[docs] could not report the documents read', error)
      }
    } while (this.pending && !this.closed)
  }
}

/** Something that receives the state of a Project's documents: a window's webContents in the app. */
export interface DocsSubscriber {
  readonly id: number | string
  send(state: DocsState): void
  /** A Product Session topic of the Project changed; a subscriber without it does not hear of topics. */
  sendTopic?(change: ProductTopicChange): void
}

export interface DocsHubOptions {
  debounceMs?: number
  /** Called with every state of every open Project, the first one included (the HANDOFF Node follows it). */
  onState?: (state: DocsState) => void
}

/** Where a Project's documents are read: its root, the label of its ADRs' status line, its Product Session folder. */
export interface DocsRoot {
  root: string
  adrStatusLabel: string | undefined
  productDir: readonly string[] | undefined
  /** The main branch the documents are read from (ADR-0107); absent: the disk. */
  source?: DocsTreeSource | undefined
}

interface OpenProject {
  watcher: Promise<DocsWatcher>
  subscribers: Map<number | string, DocsSubscriber>
  /** Makes the watcher anew with the options it was started with and this label (`DocsHub.hold`), or at another root. */
  start: (adrStatusLabel: string | undefined, at?: DocsRoot) => Promise<DocsWatcher>
  /** The label of the last open, taken by a watcher made anew. */
  adrStatusLabel: string | undefined
  /** How many holds keep the watch closed now. */
  held: number
  /** The root a release asked for while another hold kept the watch closed. */
  pendingRoot?: DocsRoot | undefined
}

/** One watcher per Project, shared by its subscribers; it stops when the last one leaves. */
export class DocsHub {
  private readonly open_ = new Map<string, OpenProject>()

  constructor(private readonly options: DocsHubOptions = {}) {}

  private notify(state: DocsState): void {
    try {
      this.options.onState?.(state)
    } catch (error) {
      console.error(`[docs] could not follow the documents of ${state.projectId}`, error)
    }
  }

  /**
   * Starts watching the Project at `root` for `subscriber` (once per subscriber) and returns its
   * state. `adrStatusLabel` is that of the Profile: an open with another one than the watcher has
   * reads the documents again with it, for every subscriber. `productDir` is the Project's Product
   * Session folder under `root` (DocsWatchOptions.productDir), taken by the open that starts the watcher, and so is
   * `source`, the main branch the documents are read from (DocsWatchOptions.source). An open of a Project whose folder
   * was not there (DocsWatcher.absent) starts its watcher again, at the root this open names.
   */
  async open(
    projectId: string,
    root: string,
    subscriber: DocsSubscriber,
    adrStatusLabel?: string,
    productDir?: readonly string[],
    source?: DocsTreeSource,
  ): Promise<DocsState> {
    let project = this.open_.get(projectId)
    const fresh = !project
    if (!project) {
      const subscribers = new Map<number | string, DocsSubscriber>()
      let where = { root, productDir, source }
      const start = (label: string | undefined, at?: DocsRoot): Promise<DocsWatcher> => {
        if (at !== undefined) where = { root: at.root, productDir: at.productDir, source: at.source }
        return startAt(label, where.root, where.productDir, where.source)
      }
      const startAt = (label: string | undefined, root: string, productDir: readonly string[] | undefined, source: DocsTreeSource | undefined): Promise<DocsWatcher> => DocsWatcher.start({
        root,
        ...(source === undefined ? {} : { source }),
        ...(label === undefined ? {} : { adrStatusLabel: label }),
        ...(this.options.debounceMs === undefined ? {} : { debounceMs: this.options.debounceMs }),
        onChange: (docs) => {
          const state = { projectId, ...docs }
          this.notify(state)
          for (const target of subscribers.values()) target.send(state)
        },
        ...(productDir === undefined
          ? {}
          : {
              productDir,
              onTopic: (name, topic) => {
                for (const target of subscribers.values()) target.sendTopic?.({ projectId, name, topic })
              },
            }),
      })
      project = { watcher: start(adrStatusLabel), subscribers, start, adrStatusLabel, held: 0 }
      this.open_.set(projectId, project)
      this.follow(projectId, project.watcher)
    }
    project.subscribers.set(subscriber.id, subscriber)
    if (!fresh) project.adrStatusLabel = adrStatusLabel
    const started = project.watcher
    let watcher = await started
    if (!fresh) {
      if (watcher.absent && project.held === 0 && project.watcher === started && this.open_.get(projectId) === project)
        await this.restart(projectId, project, { root, adrStatusLabel, productDir, source })
      watcher = await project.watcher
      await watcher.relabel(adrStatusLabel)
    }
    return { projectId, ...watcher.current }
  }

  /**
   * Reports the first state of a watcher that started; one that did not takes its Project out. A watcher whose first
   * read failed (DocsWatcher.start) reports nothing until a read works, through `onChange`: no read is not "no
   * HANDOFF.md", and the HANDOFF Node stays as it was (src/main/ipc/docs.ts).
   */
  private follow(projectId: string, watcher: Promise<DocsWatcher>): void {
    watcher.then(
      (started) => (started.read ? this.notify({ projectId, ...started.current }) : undefined),
      () => {
        if (this.open_.get(projectId)?.watcher === watcher) this.open_.delete(projectId)
      },
    )
  }

  /**
   * Closes the watch of the Project and keeps its subscribers while something else renames or
   * removes the folder it watches: Windows refuses to rename a folder while a watch holds a handle
   * inside it (EPERM), and the Harness's `project-connect --remove` renames the Profile folder, which
   * holds a Silent Project's Workflow folder, the root watched here (src/main/projects/remove.ts).
   * The returned function watches it again for the subscribers left, once every hold has let go,
   * and sends them its state. Nothing is held when the Project is not watched. Given `at`, the watch
   * follows the documents to that root: the move of a Project's workflow files between Full and Silent
   * mode (src/main/ipc/profile-edit.ts) changes where they are.
   */
  async hold(projectId: string): Promise<(at?: DocsRoot) => Promise<void>> {
    const project = this.open_.get(projectId)
    if (!project) return () => Promise.resolve()
    project.held += 1
    await (await project.watcher.catch(() => null))?.close()
    let released = false
    return async (at?: DocsRoot) => {
      if (released) return
      released = true
      project.held -= 1
      // Kept even while another hold still keeps the watch closed: the last release starts it there.
      if (at !== undefined) {
        project.pendingRoot = at
        project.adrStatusLabel = at.adrStatusLabel
      }
      const now = this.open_.get(projectId)
      if (now !== project) {
        // The last subscriber left during the hold and a new open started another watch meanwhile, at the root
        // it was told then: it follows the documents to `at` as well (or the last of its own holds does).
        if (now === undefined || at === undefined) return
        if (now.held > 0) {
          now.pendingRoot = at
          now.adrStatusLabel = at.adrStatusLabel
          return
        }
        now.adrStatusLabel = at.adrStatusLabel
        await (await now.watcher.catch(() => null))?.close()
        if (this.open_.get(projectId) !== now || now.held > 0) return
        await this.restart(projectId, now, at)
        return
      }
      if (project.held > 0) return
      const root = project.pendingRoot
      project.pendingRoot = undefined
      await this.restart(projectId, project, root)
    }
  }

  /**
   * Starts the watch of `project` anew (at `at`, or where it was) and sends its subscribers the state. A watcher whose
   * first read failed sends nothing here, as in `follow`: the windows keep the documents they show, and the first read
   * that works reaches them through `onChange`.
   */
  private async restart(projectId: string, project: OpenProject, at: DocsRoot | undefined): Promise<void> {
    const previous = project.watcher
    const watcher = project.start(project.adrStatusLabel, at)
    project.watcher = watcher
    this.follow(projectId, watcher)
    const [before, fresh] = await Promise.all([previous, watcher].map((each) => each.catch(() => null)))
    if (before && fresh) fresh.takeTopics(before)
    if (!fresh?.read || project.watcher !== watcher) return
    const state = { projectId, ...fresh.current }
    for (const target of project.subscribers.values()) target.send(state)
  }

  /**
   * The Product Session topic `name` of an open Project as it reads now (DocsWatcher.topic), null
   * when its folder is not there; undefined when the Project is not open here, or its watcher did not start.
   */
  async topic(projectId: string, name: string): Promise<ProductTopic | null | undefined> {
    const watcher = await this.open_.get(projectId)?.watcher.catch(() => undefined)
    return watcher?.topic(name)
  }

  /** Whether the Project is open here and its folder was not there when its watcher started (DocsWatcher.absent). */
  async absent(projectId: string): Promise<boolean> {
    return (await this.open_.get(projectId)?.watcher.catch(() => undefined))?.absent === true
  }

  /** Ends `subscriberId`'s interest in the Project; false when it was not subscribed. */
  async close(projectId: string, subscriberId: number | string): Promise<boolean> {
    const project = this.open_.get(projectId)
    if (!project || !project.subscribers.delete(subscriberId)) return false
    if (project.subscribers.size === 0) {
      this.open_.delete(projectId)
      await (await project.watcher.catch(() => null))?.close()
    }
    return true
  }

  /** Drops a subscriber from every Project, e.g. when its window is gone. */
  async drop(subscriberId: number | string): Promise<void> {
    await Promise.all([...this.open_.keys()].map((projectId) => this.close(projectId, subscriberId)))
  }

  /** The Projects being watched; for tests. */
  get projects(): string[] {
    return [...this.open_.keys()]
  }

  async closeAll(): Promise<void> {
    const projects = [...this.open_.values()]
    this.open_.clear()
    await Promise.all(projects.map(async (project) => (await project.watcher.catch(() => null))?.close()))
  }
}
