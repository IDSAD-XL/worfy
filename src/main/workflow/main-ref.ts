// Which commit of a Project the workflow is read from (ADR-0107; worfy-polish ticket 118).
//
// In Full mode with the Tickets in git, the list of Epics and Tickets, the specs, the text of the Tickets, the
// state file and the ADRs are read from the Project's main branch, never from the working tree of its folder: the
// folder may lag behind, sit on a detached HEAD or on a branch, and hold untracked files. `mainBranch` names that branch:
// the one of the Profile's `worktree.base`, else the one `refs/remotes/origin/HEAD` points to, else `main` or `master`. It is
// the branch of `origin` for a Project whose Tickets end with a PR (`workflow.finish` `pr-green-ci`, or none named), and
// the local branch for one whose Tickets are merged locally (`local-green`). In `local-green` a folder
// that stands on `<main>` or on a Ticket's branch is read as it is: there the Harness writes the status (`ticket
// claim`) and does not commit it yet; a detached folder or one on any other branch reads the local `<main>`.
//
// The working tree is read, as before this ticket, where it is the truth: Silent mode (the Workflow folder lives in no
// branch), and a Tickets root outside git. It is read too, with a reason the window shows, when the main branch does
// not resolve: no `origin`, an empty repository.
//
// The files of a commit come from git objects: one `git ls-tree -r -z` of the folders a read needs and one
// `git cat-file --batch` of the files it reads, never a `git show` per file and never a checkout. Nothing here writes.
import { execFile, spawn } from 'node:child_process'
import { realpath, stat } from 'node:fs/promises'
import * as nativePath from 'node:path'
import { parseTicketBranch } from '../../shared/workflow/ticket-ref'
import type { WorkflowSourceView } from '../../shared/workflow/types'
import { localName } from '../changes/base'
import { noteGit } from '../git/xcode-license'
import type { FetchStatus } from './fetch'

/** Runs git in `cwd` with `args` and answers its stdout; rejects when git fails. */
export type RefGitRunner = (cwd: string, args: string[]) => Promise<string>

const MAX_OUTPUT = 256 * 1024 * 1024
const TIMEOUT_MS = 60_000

/** The default git runner: no prompt, no optional locks, and no variable that points git at another repository. */
export const runGit: RefGitRunner = (cwd, args) =>
  new Promise((resolvePromise, reject) => {
    execFile('git', args, { cwd, encoding: 'utf8', maxBuffer: MAX_OUTPUT, timeout: TIMEOUT_MS, env: gitEnv(process.env) }, (error, stdout) => {
      noteGit(error)
      if (error) reject(error)
      else resolvePromise(stdout)
    })
  })

/** Variables that would make git read another repository than the one in `cwd`. */
export const GIT_LOCATION_VARS = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_COMMON_DIR', 'GIT_NAMESPACE']

/**
 * `env` without the variables that point git elsewhere, with no password prompt and no optional lock. Every git worfy
 * runs for the workflow, its releases (release.ts), the Gate, the list of Sessions, the key of an Autopilot run, Work
 * track, the runs of Schedules, the build of an Update and the move of the Harness gets it.
 */
export function gitEnv(env: Readonly<Record<string, string | undefined>>): Record<string, string | undefined> {
  const clean = Object.fromEntries(Object.entries(env).filter(([name]) => !GIT_LOCATION_VARS.includes(name.toUpperCase())))
  return { ...clean, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' }
}

/** The main branch of the Project, read from git objects. */
export interface MainRef {
  kind: 'ref'
  /** The full name of the ref read: `refs/remotes/origin/main`, `refs/heads/main`. */
  ref: string
  /** The commit it pointed at when the read began; every file of the read comes from it. */
  sha: string
  /** When that commit was made, in ms. */
  committedAt: number
  /** The top level of the repository as git printed it. */
  top: string
  /** The Tickets root inside the repository, `/` between the parts. */
  ticketsRel: string
  /** The Project root inside the repository, `/` between the parts; '' at the top level. */
  rootRel: string
  /** The branch `git fetch origin` brings up to date; null for a local branch, which nothing fetches. */
  fetchBranch: string | null
  /** The branch the Profile names, not here yet: fetched beside `fetchBranch`, and read once it has come. The server may have none. */
  fetchToo?: string
}

/** The working tree of the Project folder. */
export interface WorkingTree {
  kind: 'tree'
  /**
   * Why the working tree is read though the Tickets are in git (the main branch did not resolve): the window shows it
   * with the "As of" line. Null where the working tree is the truth: Silent mode, a Tickets root outside git.
   */
  reason: string | null
  /** HEAD of the folder when `reason` is set and HEAD resolves; else null. */
  sha: string | null
  /** The branch fetch is to bring as `origin/<branch>` when the Project ends Tickets with a PR; null otherwise. */
  fetchBranch: string | null
}

export type WorkflowSource = MainRef | WorkingTree

/** What of a Project's layout says where its workflow is read from. */
export interface SourceLayout {
  mode: 'full' | 'silent'
  ticketsRoot: string
  /** `workflow.finish` of the Profile; null or absent when it names none. */
  finish?: 'pr-green-ci' | 'local-green' | null
  /** `worktree.base` of the Profile (`origin/main`, `main`); null or absent when it names none. */
  mainBranch?: string | null
}

const TREE: WorkingTree = Object.freeze({ kind: 'tree', reason: null, sha: null, fetchBranch: null })

/** A branch on the server of a remote. */
export interface BasePlace {
  remote: string
  branch: string
}

/**
 * The branches `base`, a `worktree.base`, may stand for in a clone with `remotes`: `origin/develop` and `develop` are the one
 * of origin. `upstream/dev`, with a remote `upstream`, is a branch of origin with that whole name or else `dev` of upstream, in
 * this order (`harness/bin/land` takes the remote alone). Of two remotes that fit, the longer name.
 */
export function basePlaces(base: string, remotes: readonly string[]): [BasePlace, BasePlace?] {
  const own: BasePlace = { remote: 'origin', branch: localName(base) }
  const name = base.trim().replace(/^refs\/remotes\//u, '')
  const [remote] = remotes.filter((each) => name.startsWith(`${each}/`) && name.length > each.length + 1).sort((a, b) => b.length - a.length)
  if (remote === undefined || remote === 'origin') return [own]
  const other: BasePlace = { remote, branch: name.slice(remote.length + 1) }
  // Written in full it is that remote's, and no branch of origin.
  return name === base.trim() ? [own, other] : [other]
}

/** The main branch of a repository, as `mainBranch` found it. */
export interface MainBranch {
  /** Its name without a remote: `main`, `master`, `feature/main`. The name it would have when the repository has no such branch. */
  name: string
  /** The remote it is a branch of. */
  remote: string
  /** The ref found: a local branch, or a branch of a remote as the last fetch left it. Null when there is none. */
  commit: { ref: string; sha: string; at: number } | null
  /** The branch of origin the Profile names, when there is none here and this one, of the remote's HEAD, is read in its place. */
  standsInFor?: string
}

/** The main branches of a repository whose Profile names none, in the order looked for. */
const UNNAMED: readonly BasePlace[] = [{ remote: 'origin', branch: 'main' }, { remote: 'origin', branch: 'master' }]

/**
 * The main branch of the repository `ask` runs git in (its stdout, '' when git failed): the one place that names it
 * (worfy-polish ticket 509). `base` is `worktree.base` of the Profile as it is written.
 * - Named by the Profile: the branch of the whole name, else the one of its name on the remote it begins with
 *   (basePlaces). The remotes are the repository's own, so `feature/main` is never `main` without a remote `feature`.
 * - Not named: `main`, the branch the remote's HEAD points to, `master`. Of a remote its HEAD comes first.
 * `where`: `local` — the local branch; `origin` — the branch of `origin`, the only remote worfy fetches; `remotes` — of
 * the remote the Profile names too. A named branch that `origin` or its remote does not have gives way to the remote's HEAD.
 */
export async function mainBranch(ask: (args: string[]) => Promise<string>, base: string | null | undefined, where: 'local' | 'origin' | 'remotes'): Promise<MainBranch> {
  const written = (base ?? '').trim()
  // `origin/HEAD` names no branch: it is what is looked for when none is named.
  const named = /(?:^|\/)HEAD$/u.test(written) ? '' : localName(written)
  const remotes = where !== 'origin' && named.includes('/') ? (await ask(['remote'])).split(/\r?\n/u).filter((name) => name !== '') : []
  const places = named === '' ? UNNAMED : basePlaces(written, remotes).flatMap((place) => place ?? [])
  const refOf = ({ remote, branch }: BasePlace): string => (where === 'local' ? `refs/heads/${branch}` : `refs/remotes/${remote}/${branch}`)

  const rows = new Map<string, { sha: string; symref: string; at: number }>()
  const list = async (refs: readonly string[]): Promise<void> => {
    const listed = await ask(['for-each-ref', '--format=%(refname)%00%(objectname)%00%(symref)%00%(committerdate:unix)', ...refs])
    for (const line of listed.split('\n')) {
      const [ref, sha, symref, at] = line.replace(/\r$/u, '').split('\0')
      if (ref && sha && /^[0-9a-f]{40,64}$/u.test(sha)) rows.set(ref, { sha, symref: symref ?? '', at: Number(at) * 1000 || 0 })
    }
  }
  const found = (place: BasePlace, ref = refOf(place)): MainBranch | null => {
    const row = rows.get(ref)
    return row === undefined ? null : { name: place.branch, remote: place.remote, commit: { ref, sha: row.sha, at: row.at } }
  }
  const first = (among: readonly BasePlace[]): MainBranch | null => among.map((place) => found(place)).find((each) => each !== null) ?? null

  // A Profile that names a local branch means it: no HEAD stands in for it.
  const asksHead = where !== 'local' || named === ''
  await list([...places.map(refOf), ...(!asksHead ? [] : where === 'origin' ? ['refs/remotes/origin/HEAD'] : ['refs/remotes/*/HEAD'])])
  const heads = [...rows].flatMap(([ref, row]) => {
    const remote = /^refs\/remotes\/([^/]+)\/HEAD$/u.exec(ref)?.[1]
    if (remote === undefined) return []
    const own = `refs/remotes/${remote}/`
    return [{ remote, ref: row.symref || ref, sha: row.sha, at: row.at, branch: row.symref.startsWith(own) ? row.symref.slice(own.length) : null }]
  })
  // The HEAD of the only remote when there is no origin's.
  const head = heads.find((each) => each.remote === 'origin') ?? (heads.length === 1 ? heads[0] : undefined)
  const missing: MainBranch = named === '' ? { name: head?.branch ?? 'main', remote: head?.remote ?? 'origin', commit: null } : { name: places.at(-1)!.branch, remote: places.at(-1)!.remote, commit: null }

  if (where === 'local') {
    if (named !== '') return first(places) ?? missing
    const main = found(UNNAMED[0]!)
    if (main !== null) return main
    if (head?.branch) {
      const place = { remote: head.remote, branch: head.branch }
      await list([refOf(place)])
      const local = found(place)
      if (local !== null) return local
    }
    return found(UNNAMED[1]!) ?? missing
  }
  const atHead: MainBranch | null = head === undefined ? null : { name: head.branch ?? places[0]!.branch, remote: head.remote, commit: { ref: head.ref, sha: head.sha, at: head.at } }
  if (named !== '') return first(places) ?? (atHead === null ? missing : { ...atHead, standsInFor: places[0]!.branch })
  return (head?.remote === 'origin' ? atHead : null) ?? first(places) ?? atHead ?? missing
}

/** `path` relative to `from` with `/` between the parts, or null when it is outside `from`. */
function inside(from: string, path: string, paths: typeof nativePath): string | null {
  const rel = paths.relative(from, path)
  if (rel === '..' || rel.startsWith(`..${paths.sep}`) || paths.isAbsolute(rel)) return null
  return rel.split(paths.sep).join('/')
}

/** The real path of `path`, or of its nearest folder that exists with the rest added: the Tickets root may be in the branch only. */
async function realOrNearest(path: string, paths: typeof nativePath): Promise<string> {
  let existing = path
  while (!(await stat(existing).then(() => true, () => false)) && paths.dirname(existing) !== existing) existing = paths.dirname(existing)
  const real = await realpath(existing).catch(() => existing)
  return existing === path ? real : paths.join(real, paths.relative(existing, path))
}

/** Where the Tickets root and the Project root lie in their repository. */
interface Place {
  top: string
  ticketsRel: string
  rootRel: string
}

/** How long the place of a Project in its repository is kept: it changes only when the repository itself does. */
export const PLACE_TTL_MS = 60_000
const places = new Map<string, { at: number; place: Promise<Place | null> }>()

/** Drops what is kept of the place of the Project at `root`: the next read asks git (its folder came back, watch.ts). */
export function forgetPlace(root: string): void {
  const prefix = `${nativePath.resolve(root)}\0`
  for (const key of [...places.keys()]) if (key.startsWith(prefix)) places.delete(key)
}

/**
 * The place of the Tickets root in its repository, or null where the working tree is read (see resolveSource). Rejects
 * when git did not start: the Project folder is not there (a disk not mounted yet), and nothing is known of its place.
 */
async function placeOf(root: string, ticketsRoot: string, git: RefGitRunner, paths: typeof nativePath): Promise<Place | null> {
  let top: string
  try {
    top = (await git(root, ['rev-parse', '--show-toplevel'])).trim()
  } catch (error) {
    // An exit code of git is a number; a string is the system's reason for a start that failed (ENOENT).
    if (typeof (error as { code?: unknown } | null)?.code === 'string') throw error
    return null
  }
  if (top === '') return null
  // git prints the real path (C:/… on Windows); both sides are compared as real paths, as epic-status does.
  const topReal = await realpath(top).catch(() => top)
  const ticketsRel = inside(topReal, await realOrNearest(paths.resolve(ticketsRoot), paths), paths)
  const rootRel = inside(topReal, await realOrNearest(paths.resolve(root), paths), paths)
  // A Tickets root in another repository, or the top level itself (epic-status refuses --ref there): the working tree.
  if (ticketsRel === null || ticketsRel === '' || rootRel === null) return null
  return { top, ticketsRel, rootRel }
}

export interface ResolveOptions {
  /** The git runner; runGit by default. A runner given here also skips the cache of the place (tests). */
  git?: RefGitRunner
  paths?: typeof nativePath
  /**
   * Whether a working tree read in place of the main branch asks for its HEAD and its `origin` too (the "As of" line
   * and the fetch need them; a read of one document does not). True by default.
   */
  details?: boolean
  now?: number
}

/** placeOf, kept for PLACE_TTL_MS; null also when git did not start. */
async function keptPlace(root: string, ticketsRoot: string, { git = runGit, paths = nativePath, now = Date.now() }: ResolveOptions): Promise<Place | null> {
  const key = `${paths.resolve(root)}\0${paths.resolve(ticketsRoot)}`
  const cached = git === runGit ? places.get(key) : undefined
  let place: Promise<Place | null>
  if (cached !== undefined && now - cached.at < PLACE_TTL_MS) place = cached.place
  else {
    place = placeOf(root, ticketsRoot, git, paths)
    if (git === runGit) places.set(key, { at: now, place })
  }
  return place.catch(() => {
    // Not kept: the folder that comes a moment later is asked at once (worfy-polish ticket 312).
    if (places.get(key)?.place === place) places.delete(key)
    return null
  })
}

/**
 * The Tickets of a local branch, for `refTree`: where the status of a Ticket with `fromBranch` was read (reader.ts). Null
 * where no branch holds them: Silent mode, a Tickets root outside git. Whether the branch is there, its first read says.
 */
export async function branchSource(root: string, layout: SourceLayout, branch: string, options: ResolveOptions = {}): Promise<Pick<MainRef, 'top' | 'sha' | 'committedAt' | 'ticketsRel'> | null> {
  const place = layout.mode === 'silent' ? null : await keptPlace(root, layout.ticketsRoot, options)
  return place === null ? null : { top: place.top, ticketsRel: place.ticketsRel, sha: `refs/heads/${branch}`, committedAt: 0 }
}

/**
 * Where the workflow of the Project at `root` is read from now (see the top of the file). Never throws: a git that
 * fails is a Tickets root outside git, read from the working tree; a main branch that does not resolve is the
 * working tree with the reason. The place of the Project in its repository is kept for PLACE_TTL_MS, so a read asks
 * git one question more than before (`for-each-ref`) once that place is known.
 */
export async function resolveSource(root: string, layout: SourceLayout, options: ResolveOptions | RefGitRunner = {}): Promise<WorkflowSource> {
  const given = typeof options === 'function' ? { git: options } : options
  const { git = runGit, details = true } = given
  if (layout.mode === 'silent') return TREE
  const found = await keptPlace(root, layout.ticketsRoot, given)
  if (found === null) return TREE
  const { top, ticketsRel, rootRel } = found

  // git that fails is read as a ref that does not resolve.
  const ask = (args: string[]): Promise<string> => git(root, args).catch(() => '')
  const local = layout.finish === 'local-green'
  let branch: string | null = null
  if (local) {
    // In local-green the folder is where the Harness writes the status: `ticket claim` changes the Ticket file there,
    // on main or on the Ticket's branch, and that edit is not committed yet. A folder that stands on main or on a
    // Ticket's branch is that place and is read as it is; one that is detached or on any other branch is not, and
    // the local main is read instead.
    const head = (await ask(['symbolic-ref', '-q', 'HEAD'])).trim()
    branch = head.startsWith('refs/heads/') ? head.slice('refs/heads/'.length) : null
    if (branch !== null && parseTicketBranch(branch) !== null) return TREE
  }
  const { name, commit, standsInFor } = await mainBranch(ask, layout.mainBranch, local ? 'local' : 'origin')
  if (branch === name) return TREE
  if (commit === null) {
    const reason = local
      ? `the main branch ${name} does not resolve in ${top}: the Project folder is read`
      : `neither origin/HEAD nor origin/${name} resolves in ${top}: the Project folder is read`
    if (!details) return { kind: 'tree', reason, sha: null, fetchBranch: null }
    const sha = await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']).then((out) => out.trim() || null, () => null)
    // A fetch may bring origin/<main> to a repository that has an origin; one with none has nothing to fetch.
    const origin = local ? false : await git(root, ['remote', 'get-url', 'origin']).then((out) => out.trim() !== '', () => false)
    return { kind: 'tree', reason, sha, fetchBranch: origin ? name : null }
  }
  return { kind: 'ref', ref: commit.ref, sha: commit.sha, committedAt: commit.at, top, ticketsRel, rootRel, fetchBranch: local ? null : name, ...(standsInFor === undefined ? {} : { fetchToo: standsInFor }) }
}

/** A key that changes when a read would give something else: another ref or commit, or the working tree. */
export function sourceKey(source: WorkflowSource | null): string {
  if (source === null) return ''
  return source.kind === 'ref' ? `ref\n${source.ref}\n${source.sha}\n${source.ticketsRel}` : `tree\n${source.reason ?? ''}\n${source.sha ?? ''}`
}

/** How long fetch may keep failing before the window says the list may be old. */
export const FETCH_STALE_AFTER_MS = 10 * 60_000

/**
 * What the window is told about the source of the list (WorkflowModel.source): null where the working tree is the
 * truth. A notice — the "As of" line — when the main branch did not resolve, or when fetch has failed for longer
 * than `staleAfterMs`.
 */
export function sourceView(source: WorkflowSource, fetch: FetchStatus | null = null, now: number = Date.now(), staleAfterMs: number = FETCH_STALE_AFTER_MS): WorkflowSourceView | null {
  if (source.kind === 'tree') return source.reason === null ? null : { ref: null, sha: source.sha, updatedAt: null, notice: source.reason }
  const stale = fetch !== null && fetch.failingSince !== null && now - fetch.failingSince >= staleAfterMs
  if (!stale) return { ref: source.ref, sha: source.sha, updatedAt: null, notice: null }
  // The time of the last fetch that worked is in the model only beside the notice that shows it: while fetches work,
  // each would change the model and send every subscriber a change in which main did not move.
  const minutes = Math.floor((now - fetch.failingSince!) / 60_000)
  const updatedAt = fetch.lastOk === null ? null : new Date(fetch.lastOk).toISOString()
  return { ref: source.ref, sha: source.sha, updatedAt, notice: `git fetch origin has failed for ${minutes} min: ${fetch.error ?? 'no reason given'}` }
}

// ── the files of a commit ────────────────────────────────────────────────────

/** The files of one commit under a few folders, read from git objects. Paths are relative to `base`, with `/`. */
export interface RepoTree {
  /** The commit. */
  readonly sha: string
  /** When it was made, in ms. */
  readonly committedAt: number
  /** The names directly in folder `dir`; [] when it is no folder of the commit or lies outside what was listed. */
  names(dir: string): Promise<string[]>
  /**
   * The texts of the files, by path, from one `git cat-file --batch`. A path that is no file of the commit (a folder,
   * a link, a submodule), or larger than `maxBytes`, is not in the answer.
   */
  texts(files: readonly string[], maxBytes?: number): Promise<Map<string, string>>
  /**
   * When each file matching `pattern` (a glob under `base`; `*` stops at `/`) was added, in ms, by path, from one
   * `git log` of the commit's history; a file whose addition git cannot tell is not in the answer. Empty when git fails.
   */
  addedAt(pattern: string): Promise<Map<string, number>>
}

/** A RepoTree that also lists files and tells when each was last changed: what the Epic overview reads (src/main/ipc/epic.ts). */
export interface CommitTree extends RepoTree {
  /**
   * The regular files under folder `dir` (any depth), paths relative to `base`, sorted; a link (120000) or a submodule
   * is no file here. '' lists every file of the scope.
   */
  files(dir: string): Promise<string[]>
  /**
   * As addedAt, the time of the last commit of the first-parent line of the commit (main's own commits and merges)
   * that changed each file.
   */
  changedAt(pattern: string): Promise<Map<string, number>>
}

/** Runs `git cat-file --batch` in `cwd` with `input` on stdin; answers its stdout. Tests replace it. */
export type CatFileRunner = (cwd: string, input: string) => Promise<Buffer>

export const catFile: CatFileRunner = (cwd, input) =>
  new Promise((resolvePromise, reject) => {
    const child = spawn('git', ['cat-file', '--batch'], { cwd, env: gitEnv(process.env), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    const chunks: Buffer[] = []
    let size = 0
    let stderr = ''
    const timer = setTimeout(() => child.kill(), TIMEOUT_MS)
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_OUTPUT) child.kill()
      else chunks.push(chunk)
    })
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')))
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      if (code === 0) resolvePromise(Buffer.concat(chunks))
      else reject(new Error(`git cat-file --batch ended with ${code === null ? `the signal ${signal}` : `exit code ${code}`}${stderr.trim() ? `: ${stderr.trim()}` : ''}`))
    })
    child.stdin.on('error', () => undefined)
    child.stdin.end(input)
  })

/** Splits the answer of `git cat-file --batch` into the contents of the objects asked, in order; null for a missing one. */
export function parseCatFile(out: Buffer, count: number): (Buffer | null)[] {
  const result: (Buffer | null)[] = []
  let at = 0
  for (let index = 0; index < count && at < out.length; index += 1) {
    const end = out.indexOf(0x0a, at)
    if (end === -1) break
    const header = out.subarray(at, end).toString('utf8').split(' ')
    at = end + 1
    if (header.length !== 3 || header[1] === 'missing') {
      result.push(null)
      continue
    }
    const size = Number(header[2])
    result.push(header[1] === 'blob' ? out.subarray(at, at + size) : null)
    // The content is followed by a newline.
    at += size + 1
  }
  while (result.length < count) result.push(null)
  return result
}

/** One entry of `git ls-tree -r`. */
interface TreeEntry {
  mode: string
  type: string
  oid: string
}

/**
 * The files of commit `source.sha` under `base` (a folder of the repository, `/` between the parts; '' for the top
 * level), limited to the folders and files of `scope` (relative to `base`; '' for all of it). The listing is one
 * `git ls-tree -r -z`, taken at the first ask; each `texts` is one `git cat-file --batch`.
 */
export function refTree(source: Pick<MainRef, 'top' | 'sha' | 'committedAt'>, base: string, scope: readonly string[] = [''], git: RefGitRunner = runGit, cat: CatFileRunner = catFile): CommitTree {
  const prefix = base === '' ? '' : `${base}/`
  let listing: Promise<Map<string, TreeEntry>> | null = null
  const list = (): Promise<Map<string, TreeEntry>> => {
    listing ??= (async () => {
      const specs = scope.map((part) => (part === '' ? (base === '' ? '.' : base) : `${prefix}${part}`))
      // Literal pathspecs: an Epic named with `*` or `?` is a name, not a pattern.
      const out = await git(source.top, ['--literal-pathspecs', 'ls-tree', '-r', '-z', '--full-tree', source.sha, '--', ...specs])
      const entries = new Map<string, TreeEntry>()
      for (const record of out.split('\0')) {
        const tab = record.indexOf('\t')
        if (tab === -1) continue
        const [mode, type, oid] = record.slice(0, tab).split(' ')
        const path = record.slice(tab + 1)
        if (!mode || !type || !oid || !path.startsWith(prefix)) continue
        entries.set(path.slice(prefix.length), { mode, type, oid })
      }
      return entries
    })()
    return listing
  }
  return {
    sha: source.sha,
    committedAt: source.committedAt,
    async names(dir) {
      const entries = await list()
      const from = dir === '' ? '' : `${dir.replace(/\/+$/u, '')}/`
      const names = new Set<string>()
      for (const path of entries.keys()) {
        if (!path.startsWith(from)) continue
        const name = path.slice(from.length).split('/')[0]
        if (name) names.add(name)
      }
      return [...names].sort()
    },
    async texts(files, maxBytes = Infinity) {
      const entries = await list()
      // Symlinks (120000) and submodules are not files a reader follows.
      const wanted = files.filter((file) => {
        const entry = entries.get(file)
        return entry !== undefined && entry.type === 'blob' && entry.mode !== '120000'
      })
      const result = new Map<string, string>()
      if (wanted.length === 0) return result
      const contents = parseCatFile(await cat(source.top, wanted.map((file) => `${entries.get(file)!.oid}\n`).join('')), wanted.length)
      wanted.forEach((file, index) => {
        const content = contents[index]
        if (content != null && content.length <= maxBytes) result.set(file, content.toString('utf8'))
      })
      return result
    },
    addedAt: (pattern) => logTimes(['--diff-filter=A'], pattern),
    async files(dir) {
      const entries = await list()
      const from = dir === '' ? '' : `${dir.replace(/\/+$/u, '')}/`
      return [...entries]
        .filter(([path, entry]) => path.startsWith(from) && entry.type === 'blob' && entry.mode !== '120000')
        .map(([path]) => path)
        .sort()
    },
    // Along the first parents only: a merged Ticket is dated by the commit that brought it to main, not by its branch.
    changedAt: (pattern) => logTimes(['--first-parent'], pattern),
  }

  /** The time of the newest commit of `git log <filter>` that names each file matching `pattern`, by path. */
  async function logTimes(filter: readonly string[], pattern: string): Promise<Map<string, number>> {
    // A glob pathspec: the base itself is a name, so its glob characters are escaped.
    const glob = `:(glob)${prefix.replace(/[*?[\]\\]/gu, '\\$&')}${pattern}`
    const out = await git(source.top, ['-c', 'core.quotePath=false', 'log', ...filter, '--no-renames', '--format=@%ct', '--name-only', source.sha, '--', glob]).catch(() => '')
    const result = new Map<string, number>()
    let at: number | null = null
    for (const line of out.split(/\r?\n/u)) {
      if (line.startsWith('@')) at = Number(line.slice(1)) * 1000
      // The newest commit comes first: a file added, removed and added again keeps the last time.
      else if (line !== '' && line.startsWith(prefix) && at !== null && Number.isFinite(at) && !result.has(line.slice(prefix.length))) result.set(line.slice(prefix.length), at)
    }
    return result
  }
}

// ── the moves of the main branch ─────────────────────────────────────────────

const moveListeners = new Set<(root: string) => void>()

/**
 * Says that the main branch of the Project at `root` moved: the workflow watcher calls it when a read finds another
 * commit than the one before (a fetch, a merge), and the documents' watcher reads the state file and the ADRs again.
 */
export function mainRefMoved(root: string): void {
  for (const listener of [...moveListeners]) {
    try {
      listener(root)
    } catch (error) {
      console.error('[workflow] a listener of the main branch failed', error)
    }
  }
}

/** Calls `listener` with the root of each Project whose main branch moved; the answer stops it. */
export function onMainRefMoved(listener: (root: string) => void): () => void {
  moveListeners.add(listener)
  return () => moveListeners.delete(listener)
}
