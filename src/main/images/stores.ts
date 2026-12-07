// The stores of the worfy-image:// protocol in the app (src/shared/images.ts): the copies of sent
// images (worfy-ui ticket 28), the images on each Project's Canvas (worfy-canvas ticket 23,
// src/main/layout/images.ts) and the Evidence files of each Project's Tickets (worfy-evidence ticket
// 12), and the pictures of each Project's Cards (worfy-results ticket 07). This Machine's window gets all four
// (appImageStore, for installImageProtocol and images.status); a Linked machine that asks for an image over the link
// (`images.file`, src/main/ipc/images.ts) gets the first two only (appSharedImageStore). The Evidence files and the Card
// pictures go to a Linked machine only as files of a Result (`results.file`, src/main/results/result-files.ts; worfy-results
// ticket 13): asked for by the Result's id, never by a store and a file name.
//
// An Evidence file whose address names a commit (worfy-results ticket 04; ADR-0120, point 5) is read from git objects of
// that commit when the Project's workflow is read from its main branch (resolveSource, ADR-0107): `git ls-tree` finds the
// file in the commit and `git cat-file blob` gives its bytes, git processes in the repository, which write nothing: no
// lazy fetch in a partial clone either (evidenceGitEnv). Where a file is in a commit is asked once (listedIn, worfy-polish
// ticket 225), so a picture read again costs one git process.
// Where the workflow is read from the folder — Silent mode, a Tickets root outside git, a main branch that does not
// resolve — the file comes from the Tickets root on the disk, as before.
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import {
  ATTACHMENT_IMAGES_STORE,
  CARD_PICTURE_FILE_PATTERN,
  CARD_PICTURES_STORE,
  cardPicturesStore,
  EVIDENCE_FILE_LIMIT_BYTES,
  EVIDENCE_FILE_PATTERN,
  EVIDENCE_IMAGES_STORE,
  evidenceImagesStore,
} from '../../shared/images'
import { COMMIT_SHA } from '../../shared/workflow/evidence'
import { attachmentImagesDir } from '../agent/attachments'
import { workflowPlaces, type PlaceOptions } from '../ipc/shell'
import { canvasImageStore } from '../layout/images'
import { projectStore } from '../projects/store'
import { CARD_PICTURES_DIR } from '../results/card-pictures'
import { dataRoot } from '../storage/paths'
import { projectLayouts, type ProjectLayout } from '../workflow/folder'
import { gitEnv, resolveSource, type RefGitRunner } from '../workflow/main-ref'
import { attachmentImageStore, type CommittedFile, type ImageStore, type ImageStoreLocator } from './protocol'

/** The stores a store name names on this Machine that a Linked machine may ask for, or null. */
export const appSharedImageStore = (store: string): ImageStore | null =>
  store === ATTACHMENT_IMAGES_STORE
    ? attachmentImageStore(attachmentImagesDir(dataRoot()))
    : canvasImageStore(store, { ids: () => projectStore().list().map(({ id }) => id), dataDirOf: (id) => projectStore().dataDir(id) })

/** The Projects evidenceImageStore() looks through: the ids in worfy's list, their roots and their layouts. */
export interface EvidenceProjects {
  ids: () => readonly string[]
  rootOf: (projectId: string) => string
  /** Where the Project's workflow lives (src/main/workflow/folder.ts); may reject. */
  layoutOf: (root: string) => Promise<ProjectLayout>
  /** The checks of workflowPlaces (src/main/ipc/shell.ts); replaced in tests. */
  places?: PlaceOptions
  /** git for the main branch (runGit of main-ref.ts) and the listing of a commit (evidenceGit); replaced in tests. */
  git?: RefGitRunner
  /** The bytes of a blob (readBlob); replaced in tests. */
  blob?: BlobReader
}

/** Reads blob `oid` of the repository at `cwd`, up to `limit` bytes; rejects when git fails or the blob is larger. */
export type BlobReader = (cwd: string, oid: string, limit: number) => Promise<Buffer>

const GIT_TIMEOUT_MS = 60_000
/** The most `git ls-tree` of one path prints. */
const LISTING_LIMIT_BYTES = 1024 * 1024

/**
 * The environment of the git that reads an Evidence file of a commit: that of every git worfy runs for the workflow
 * (gitEnv), and no lazy fetch. In a partial clone (`--filter=blob:none`) whose folder lags behind main, the blob of a
 * new screenshot is not in the clone; without GIT_NO_LAZY_FETCH git would fetch it from `origin` and write it into
 * `.git/objects` (ADR-0005: worfy writes nothing into a Project's repository). Without it the file is not found.
 */
export const evidenceGitEnv = (env: Readonly<Record<string, string | undefined>>): Record<string, string | undefined> => ({ ...gitEnv(env), GIT_NO_LAZY_FETCH: '1' })

/** `git <args>` in `cwd` for the files of a commit, with evidenceGitEnv; answers its stdout. */
export const evidenceGit: RefGitRunner = (cwd, args) =>
  new Promise((resolvePromise, reject) => {
    execFile('git', args, { cwd, encoding: 'utf8', maxBuffer: LISTING_LIMIT_BYTES, timeout: GIT_TIMEOUT_MS, env: evidenceGitEnv(process.env), windowsHide: true }, (error, stdout) =>
      error ? reject(error) : resolvePromise(stdout),
    )
  })

/** `git cat-file blob <oid>` as its own process, with evidenceGitEnv. */
export const readBlob: BlobReader = (cwd, oid, limit) =>
  new Promise((resolvePromise, reject) => {
    execFile('git', ['cat-file', 'blob', oid], { cwd, encoding: 'buffer', maxBuffer: limit, timeout: GIT_TIMEOUT_MS, env: evidenceGitEnv(process.env), windowsHide: true }, (error, stdout) =>
      error ? reject(error) : resolvePromise(stdout),
    )
  })

/** What `git ls-tree` said of a path in a commit: the blob and its size, or that the commit has no such file. */
type Listed = { oid: string; size: number } | 'missing'

/** How many listings listedIn keeps; the oldest goes first. A Library of 600 screenshots fits a few times over. */
const LISTED_KEPT = 4096
/** The listings of paths in commits (worfy-polish ticket 225), by repository top, commit and path. */
const listings = new Map<string, Listed>()

/**
 * Where file `path` is in commit `commit`: `git ls-tree` of that one path, asked once per repository, commit and path. A
 * commit never changes, so a blob found is kept (up to LISTED_KEPT); a file not found and a git that failed — a commit
 * the repository does not have yet — are asked again next time. A scroll back through Library reads each picture with
 * one git process, not two.
 */
async function listedIn(top: string, commit: string, path: string, git: RefGitRunner): Promise<Listed> {
  const key = `${top}\0${commit}\0${path}`
  const kept = listings.get(key)
  if (kept !== undefined) return kept
  let listed: string
  try {
    // Literal pathspecs: a name with `*` or `?` is a name, not a pattern.
    listed = await git(top, ['--literal-pathspecs', 'ls-tree', '-z', '-l', '--full-tree', `${commit}^{commit}`, '--', path])
  } catch {
    return 'missing'
  }
  let answer: Listed = 'missing'
  for (const record of listed.split('\0')) {
    const tab = record.indexOf('\t')
    if (tab === -1 || record.slice(tab + 1) !== path) continue
    const [mode, type, oid, size] = record.slice(0, tab).trim().split(/\s+/u)
    answer = type !== 'blob' || mode === '120000' || oid === undefined || !Number.isFinite(Number(size)) ? 'missing' : { oid, size: Number(size) }
    break
  }
  // A missing file is not kept: in a partial clone the blob of a path may come with the next fetch.
  if (answer === 'missing') return answer
  if (listings.size >= LISTED_KEPT) listings.delete(listings.keys().next().value!)
  listings.set(key, answer)
  return answer
}

/**
 * The file `path` (relative to the repository's top, `/` between the parts) of commit `commit` of the repository at
 * `top`, from git objects: `git ls-tree` of that one path (listedIn, once per commit and path), then the blob's bytes.
 * `missing` for a commit the repository does not have, a path that is no file there, a link (mode 120000) or a
 * submodule; `too-large` for a file over `limit`, whose bytes are not read.
 */
export async function committedFile(top: string, commit: string, path: string, limit: number, git: RefGitRunner = evidenceGit, blob: BlobReader = readBlob): Promise<CommittedFile> {
  if (!COMMIT_SHA.test(commit)) return 'missing'
  const listed = await listedIn(top, commit, path, git)
  if (listed === 'missing') return 'missing'
  if (listed.size > limit) return 'too-large'
  try {
    return { bytes: await blob(top, listed.oid, limit) }
  } catch {
    return 'missing'
  }
}

/**
 * The store a store name of the worfy-image:// protocol names when it is `evidence-<project label>` of
 * exactly one Project in the list: that Project's Tickets root, the Workflow folder's in Silent mode.
 * It serves the names of EVIDENCE_FILE_PATTERN, `<epic>/evidence/…`, clips too, up to 8 MB. Null for any
 * other name, for a layout that could not be read (where the Tickets live is unknown), and for a Tickets
 * root that workflowPlaces leaves out (the root of a disk, a folder that holds the home folder, one that
 * does not exist), as `tickets.read` does. An address that names a commit gets the file of that commit
 * (committedFile) when the workflow is read from the main branch, and the file on the disk otherwise.
 */
export async function evidenceImageStore(store: string, projects: EvidenceProjects): Promise<ImageStore | null> {
  const matches = projects.ids().filter((id) => evidenceImagesStore(id) === store)
  if (matches.length !== 1) return null
  const root = projects.rootOf(matches[0]!)
  const layout = await projects.layoutOf(root)
  // workflowPlaces gives no place at all for a layout that failed.
  if (!(await workflowPlaces(layout, projects.places)).includes(layout.ticketsRoot)) return null
  const committed = async (commit: string, name: string): Promise<CommittedFile | null> => {
    // Where the workflow is read from: only a main branch read from git objects has its Evidence there too.
    const source = await resolveSource(root, layout, { details: false, ...(projects.git === undefined ? {} : { git: projects.git }) })
    if (source.kind !== 'ref') return null
    // shortcut: each request reads the whole file again, a clip's every range too (one git process once the file's
    // listing is kept, up to 8 MB); redo with a cache by blob when seeking a clip of the main branch is slow.
    return committedFile(source.top, commit, `${source.ticketsRel}/${name}`, EVIDENCE_FILE_LIMIT_BYTES, projects.git, projects.blob)
  }
  return { dir: layout.ticketsRoot, names: EVIDENCE_FILE_PATTERN, limit: EVIDENCE_FILE_LIMIT_BYTES, nested: true, media: true, committed }
}

const appProjects: EvidenceProjects = {
  ids: () => projectStore().list().map(({ id }) => id),
  rootOf: (id) => projectStore().get(id).path,
  layoutOf: (root) => projectLayouts().get(root),
}

/** The largest Card picture served: a Node's page at twice its size is far below it. */
export const CARD_PICTURE_LIMIT_BYTES = 8 * 1024 * 1024

/**
 * The store a store name names when it is `card-pictures-<project label>` of exactly one Project in the list: that
 * Project's Card pictures, `<Project data folder>/card-pictures/` (worfy-results ticket 07), names of
 * CARD_PICTURE_FILE_PATTERN only. Null for any other name. Not in `images.file`: a Linked machine's window gets a picture
 * as a file of its Result (`results.file`, worfy-results ticket 13), read from this store.
 */
export function cardPictureImageStore(store: string, projects: { ids: () => readonly string[]; dataDirOf: (projectId: string) => string }): ImageStore | null {
  const matches = projects.ids().filter((id) => cardPicturesStore(id) === store)
  if (matches.length !== 1) return null
  return { dir: join(projects.dataDirOf(matches[0]!), CARD_PICTURES_DIR), names: CARD_PICTURE_FILE_PATTERN, limit: CARD_PICTURE_LIMIT_BYTES }
}

/** The store a store name names on this Machine, for its own window: the shared stores, the Evidence and the Card pictures of each Project. */
export const appImageStore: ImageStoreLocator = (store) =>
  store.startsWith(`${EVIDENCE_IMAGES_STORE}-`)
    ? evidenceImageStore(store, appProjects)
    : store.startsWith(`${CARD_PICTURES_STORE}-`)
      ? cardPictureImageStore(store, { ids: () => projectStore().list().map(({ id }) => id), dataDirOf: (id) => projectStore().dataDir(id) })
      : appSharedImageStore(store)
