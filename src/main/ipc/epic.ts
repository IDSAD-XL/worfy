// The `epic` channels (src/shared/ipc/epic.ts; worfy-epic-overview ticket 04): what the Epic overview reads, and a
// watch of it while the overview is open.
//
// Where from. The facts of the Epic and its Tickets are the workflow model the window already has (the hub's, read by
// epic-status); the texts come from the same source as that model (ADR-0107): the commit of the main branch the model
// was read from in Full mode — git objects, never the folder's working tree — and the Workflow folder on disk in
// Silent mode, or in Full mode when main does not resolve. One reader of the workflow, not a second one.
//
// The read boundary. A material is read only inside the Tickets root or the Workflow folder (the Project root in Full
// mode): src/shared/workflow/epic-materials.ts decides by the text of the path, then, on disk, resolveProjectFile — the
// guard of `shell.openInEditor` and `tickets.read` — resolves the links on the way (a symlink out is refused, and on
// Windows a way to a share is refused before any call through it), against the places workflowPlaces keeps (a place
// that is a disk root or holds the home folder is none). From a commit, a symlink is not a file, and nothing outside
// the repository's tree can be named. In Silent mode the repository is no place: the Workflow folder is.
//
// With the edit on top (ticket 10; ADR-0123, point 4). In Full mode a person's unsaved edit of a file, kept in worfy's
// data folder by the edit channel (src/main/ipc/epic-edit.ts), is shown in place of main's text with the mark "not in
// main yet", and both versions when main changed the file after the edit's version. An edit whose file main no longer has
// is still read, marked `gone`. Every file read carries the version an edit of it is made on.
//
// Nothing here writes, and nothing calls a model or GitHub.
import { createHash } from 'node:crypto'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import * as nativePath from 'node:path'
import { session } from 'electron'
import { EPIC_PDF_MAX, EPIC_PICTURE_MAX, epicChanged, epicImage, epicMaterial, epicPdfClose, epicPdfOpen, epicRead, epicUnwatch, epicWatch, pictureTypeOf, type EpicMaterial, type EpicRead } from '../../shared/ipc/epic'
import { NOT_UTF8, type EditVersion, type EpicFile } from '../../shared/ipc/epic-edit'
import { readEpicEdits, type KeptVersion, type StoredEdit } from '../storage/epic-edits'
import { epicOverview, type OverviewSource, type OverviewTicketFacts, type TicketFile } from '../../shared/workflow/epic-overview'
import { adrFolder, insideBoundary, liesIn, planMaterials, type MaterialPlaces, type MaterialSource, type PlannedMaterial } from '../../shared/workflow/epic-materials'
import type { WorkflowModel } from '../../shared/workflow/types'
import { PDF_PARTITION } from '../browser/attach-policy'
import { ClientHolders, clientOf, type ClientId } from '../clients'
import { installPdfViewers, PdfViewers } from '../epic/pdf-viewer'
import { PROTOTYPE_FILE_LIMIT_BYTES, type MaterialPrototype } from '../results/prototype-pages'
import { isPrototypeFile } from '../../shared/results/rules'
import { LinkSafeWatch, type LinkSafeWatchOptions } from '../link-safe-watch'
import { blobId } from '../product/save-signal'
import { projectStore } from '../projects/store'
import type { PathRules } from '../remote-links'
import { layoutFailure, projectLayouts, type ProjectLayout } from '../workflow/folder'
import { foldersOnly } from '../workflow/folder-watch'
import { catFile, onMainRefMoved, parseCatFile, refTree, resolveSource, runGit, type CatFileRunner, type MainRef, type RefGitRunner } from '../workflow/main-ref'
import { defineHandler, emit, type HandlerModule } from './index'
import { resolveProjectFile, workflowPlaces } from './shell'
import { TICKET_SIZE_MAX } from './tickets'

/** The largest file read: the limit of `tickets.read` and of the documents (1 MB). */
export const EPIC_FILE_MAX = TICKET_SIZE_MAX

/** How deep and how many files of the Epic folder are listed: an Epic folder with a large evidence tree stays cheap. */
export const EPIC_FOLDER_DEPTH = 6
export const EPIC_FOLDER_FILES = 2000

/** What the channels read with; the app's by default, stand-ins in tests. */
export interface EpicDeps {
  layout(root: string): Promise<ProjectLayout>
  /** The workflow model of the Project the hub keeps; null when it is not read. */
  model(root: string): Promise<WorkflowModel | null>
  git?: RefGitRunner
  /** The user's home folder, never a place (workflowPlaces); os.homedir() by default. */
  home?: string
  /** The Harness copy whose lock an edit of a Ticket takes (src/main/workflow/ticket-lock.ts); the bundled one by default. */
  harnessDir?: string
}

/** Where one read takes its files from. */
export interface Reading {
  layout: ProjectLayout
  places: MaterialPlaces
  /** The commit read in Full mode; null: the folders on disk. */
  ref: MainRef | null
  /** The folders a file on disk may lie in, by workflowPlaces; [] reads nothing from disk. */
  allowed: string[]
}

export const paths: PathRules = nativePath

export async function readingOf(root: string, deps: EpicDeps, sha: string | null = null): Promise<Reading> {
  const layout = await deps.layout(root)
  if (layout.failed) throw new Error(layoutFailure(layout))
  const places: MaterialPlaces = { mode: layout.mode, ticketsRoot: layout.ticketsRoot, workflowFolder: layout.workflowFolder }
  const source = await resolveSource(layout.root, layout, { details: false, ...(deps.git === undefined ? {} : { git: deps.git }) })
  if (source.kind === 'ref') return { layout, places, ref: sha === null ? source : { ...source, sha }, allowed: [] }
  return { layout, places, ref: null, allowed: await workflowPlaces(layout, { home: deps.home }) }
}

/** `path` relative to `base` with `/` between the parts. */
const slashed = (base: string, path: string): string => paths.relative(base, path).split(paths.sep).join('/')

/** Where a path of the boundary lies in the repository read from the commit, `/` between the parts; null outside it. */
export function repoPathOf(reading: Reading, path: string): string | null {
  const { ref, layout } = reading
  if (ref === null) return null
  const join = (base: string, rel: string): string => (base === '' ? rel : rel === '' ? base : `${base}/${rel}`)
  if (liesIn(layout.ticketsRoot, path, paths)) return join(ref.ticketsRel, slashed(layout.ticketsRoot, path))
  if (liesIn(layout.workflowFolder, path, paths)) return join(ref.rootRel, slashed(layout.workflowFolder, path))
  return null
}

/** The real file of `path` on disk when it lies in a place and is a file; null otherwise. */
async function onDisk(reading: Reading, path: string): Promise<string | null> {
  if (reading.allowed.length === 0) return null
  const real = await resolveProjectFile(reading.allowed[0]!, path, reading.allowed).catch(() => null)
  if (real === null) return null
  return (await stat(real).then((info) => info.isFile(), () => false)) ? real : null
}

/** The names of a folder on disk inside a place; [] when it is not there or not inside. */
async function namesOnDisk(reading: Reading, folder: string): Promise<string[]> {
  if (reading.allowed.length === 0) return []
  const real = await resolveProjectFile(reading.allowed[0]!, folder, reading.allowed).catch(() => null)
  return real === null ? [] : readdir(real).catch(() => [])
}

/**
 * The files of the Epic folder on disk, relative to it, `/` between the parts. A symlink is listed, not followed: the
 * check of the materials resolves it against the places, so one that leads out is "not found".
 */
async function epicFilesOnDisk(reading: Reading, epicDir: string): Promise<string[]> {
  if (reading.allowed.length === 0) return []
  const real = await resolveProjectFile(reading.allowed[0]!, epicDir, reading.allowed).catch(() => null)
  if (real === null) return []
  const found: string[] = []
  const walk = async (dir: string, rel: string, depth: number): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (found.length >= EPIC_FOLDER_FILES) return
      const name = rel === '' ? entry.name : `${rel}/${entry.name}`
      if (entry.isDirectory()) {
        if (depth < EPIC_FOLDER_DEPTH) await walk(paths.join(dir, entry.name), name, depth + 1)
      } else if (entry.isFile() || entry.isSymbolicLink()) found.push(name)
    }
  }
  await walk(real, '', 1)
  return found
}

const ISSUE = /^issues\/[^/]+\.md$/u

/** The texts of the Epic: spec.md and the Ticket files, and the other files of its folder. */
interface EpicFiles {
  spec: string | null
  tickets: TicketFile[]
  /** All files of the Epic folder, relative to it. */
  files: string[]
}

async function epicFilesOf(reading: Reading, epic: string, git: RefGitRunner | undefined): Promise<EpicFiles> {
  const tooLarge = (): Error => new Error(`${epic}/spec.md is larger than ${EPIC_FILE_MAX} bytes`)
  const { ref } = reading
  if (ref !== null) {
    const tree = refTree(ref, ref.ticketsRel, [epic], git)
    const files = (await tree.files(epic)).map((file) => file.slice(epic.length + 1))
    const wanted = files.filter((file) => file === 'spec.md' || ISSUE.test(file))
    const [texts, changed] = await Promise.all([tree.texts(wanted.map((file) => `${epic}/${file}`), EPIC_FILE_MAX), tree.changedAt(`${epic}/issues/*.md`)])
    if (files.includes('spec.md') && !texts.has(`${epic}/spec.md`)) throw tooLarge()
    const tickets = wanted
      .filter((file) => ISSUE.test(file) && texts.has(`${epic}/${file}`))
      .map((file) => {
        const at = changed.get(`${epic}/${file}`)
        return { name: file.slice('issues/'.length), text: texts.get(`${epic}/${file}`)!, committedAt: at === undefined ? null : new Date(at).toISOString() }
      })
    return { spec: texts.get(`${epic}/spec.md`) ?? null, tickets, files }
  }
  const epicDir = paths.join(reading.layout.ticketsRoot, epic)
  const files = await epicFilesOnDisk(reading, epicDir)
  const readSmall = async (file: string): Promise<{ text: string; mtime: string } | 'large' | null> => {
    const real = await onDisk(reading, paths.join(epicDir, ...file.split('/')))
    if (real === null) return null
    const info = await stat(real)
    if (info.size > EPIC_FILE_MAX) return 'large'
    return { text: await readFile(real, 'utf8'), mtime: info.mtime.toISOString() }
  }
  const spec = files.includes('spec.md') ? await readSmall('spec.md') : null
  if (spec === 'large') throw tooLarge()
  const tickets: TicketFile[] = []
  for (const file of files.filter((each) => ISSUE.test(each))) {
    const read = await readSmall(file)
    if (read !== null && read !== 'large') tickets.push({ name: file.slice('issues/'.length), text: read.text, mtime: read.mtime })
  }
  return { spec: spec?.text ?? null, tickets, files }
}

/** The names of the ADR folder of the mode, from the same source. */
async function adrNames(reading: Reading, git: RefGitRunner | undefined): Promise<string[]> {
  const folder = adrFolder(reading.places, paths)
  const { ref } = reading
  if (ref === null) return namesOnDisk(reading, folder)
  const rel = repoPathOf(reading, folder)
  if (rel === null) return []
  return (await refTree(ref, '', [rel], git).files(rel)).filter((file) => !file.slice(rel.length + 1).includes('/')).map((file) => file.slice(rel.length + 1))
}

/** Which of the planned materials inside the boundary are files of the source; each other one is "not found". */
async function found(reading: Reading, planned: readonly PlannedMaterial[], git: RefGitRunner | undefined): Promise<boolean[]> {
  const { ref } = reading
  if (ref === null) return Promise.all(planned.map(async (each) => each.inside && each.path !== null && (await onDisk(reading, each.path)) !== null))
  const rels = planned.map((each) => (each.inside && each.path !== null ? repoPathOf(reading, each.path) : null))
  const asked = [...new Set(rels.filter((rel): rel is string => rel !== null))]
  const files = asked.length === 0 ? new Set<string>() : new Set(await refTree(ref, '', asked, git).files(''))
  return rels.map((rel) => rel !== null && files.has(rel))
}

const PDF_NAME = /\.pdf$/iu

/** The version of each PDF of `planned` that was found (`present`), by its path: see epicMaterialSchema. */
async function pdfVersions(reading: Reading, planned: readonly PlannedMaterial[], present: readonly boolean[], git: RefGitRunner | undefined): Promise<Map<string, string>> {
  const versions = new Map<string, string>()
  // By its name, as the window decides what it draws as a PDF: one in the drafts folder is of the kind draft.
  const pdfs = planned.flatMap((each, index) => (each.path !== null && PDF_NAME.test(each.path) && present[index] === true ? [each.path] : []))
  if (pdfs.length === 0) return versions
  const { ref } = reading
  if (ref === null) {
    for (const path of pdfs) {
      const real = await onDisk(reading, path)
      const info = real === null ? null : await stat(real).catch(() => null)
      if (info !== null) versions.set(path, `${info.size}-${info.mtimeMs}`)
    }
    return versions
  }
  const rels = pdfs.map((path) => repoPathOf(reading, path))
  const blobs = await blobsOf(ref, rels.filter((rel): rel is string => rel !== null), git)
  pdfs.forEach((path, index) => {
    const blob = blobs.get(rels[index] ?? '')
    if (blob !== undefined) versions.set(path, blob)
  })
  return versions
}

/** The path a material is shown by: relative to the Workflow folder, or to the Tickets root; else what named it. */
function shownOf(places: MaterialPlaces, material: PlannedMaterial): string {
  const { path } = material
  if (path !== null && material.inside) {
    if (liesIn(places.workflowFolder, path, paths)) return slashed(places.workflowFolder, path)
    if (liesIn(places.ticketsRoot, path, paths)) return slashed(places.ticketsRoot, path)
  }
  return material.refs[0] ?? ''
}

/** The overview of the Epic, the text of its spec and its materials (src/shared/ipc/epic.ts, `epic.read`). */
export async function readEpic(root: string, epic: string, deps: EpicDeps, dataDir: string | null = null): Promise<EpicRead> {
  const model = await deps.model(root)
  if (model === null) throw new Error('the workflow of the Project is not read yet')
  if (model.error) throw new Error(model.error.message)
  const facts = model.epics.find((each) => each.epic === epic)
  if (facts === undefined) throw new Error(`${epic} is not an Epic of the Project`)
  // The commit the model was read from, so the texts and the facts agree; the newest main when the model has none.
  const sha = model.source?.ref != null && model.source.sha !== null ? model.source.sha : null
  const reading = await readingOf(root, deps, sha)
  const files = await epicFilesOf(reading, epic, deps.git)

  const epicDir = paths.join(reading.places.ticketsRoot, epic)
  const specPath = paths.join(epicDir, 'spec.md')
  const unsaved = dataDir === null ? [] : await unsavedEdits(reading, dataDir, deps.git)
  for (const { edit } of unsaved) {
    if (edit.path === specPath && files.spec !== null) files.spec = edit.text
    const ticket = files.tickets.find((each) => paths.join(epicDir, 'issues', each.name) === edit.path)
    if (ticket !== undefined) ticket.text = edit.text
  }
  const specFile = files.spec === null ? null : stateOf(await fileOf(reading, epic, specPath, deps.git, dataDir))
  const edits = unsaved.map(({ edit, conflict, gone, notUtf8 }) => ({ path: edit.path, shown: slashed(reading.places.workflowFolder, edit.path), conflict, ...(gone ? { gone } : {}), ...(notUtf8 ? { notUtf8 } : {}) }))

  const sources: MaterialSource[] = [
    ...(files.spec === null ? [] : [{ path: paths.join(epicDir, 'spec.md'), text: files.spec }]),
    ...files.tickets.map((each) => ({ path: paths.join(epicDir, 'issues', each.name), text: each.text })),
  ]
  const planned = planMaterials({ places: reading.places, epic, sources, adrFiles: await adrNames(reading, deps.git), epicFiles: files.files, paths })
  const present = await found(reading, planned, deps.git)
  const versions = await pdfVersions(reading, planned, present, deps.git)
  const materials: EpicMaterial[] = planned.map((each, index) => {
    const version = each.path === null ? undefined : versions.get(each.path)
    return {
      kind: each.kind,
      path: each.path,
      shown: shownOf(reading.places, each),
      refs: each.refs,
      from: each.from,
      found: present[index]!,
      ...(version === undefined ? {} : { version }),
    }
  })

  const source: OverviewSource = reading.layout.mode === 'silent' ? { mode: 'silent' } : { mode: 'full', sha: reading.ref?.sha ?? null }
  const tickets: OverviewTicketFacts[] = model.tickets.filter((each) => each.epic === epic)
  const overview = epicOverview({ source, epic: facts, tickets, spec: files.spec, ticketFiles: files.tickets })
  return { overview, spec: files.spec, specFile, materials, edits }
}

/**
 * The unsaved edits of the Project that main does not have yet, Full mode only: each with `conflict` when main changed
 * the file after the edit's version, `gone` when it no longer has it, and `notUtf8` when the file it was made on is not
 * UTF-8 text (an edit an earlier worfy kept; «Save» does not send it).
 */
async function unsavedEdits(reading: Reading, dataDir: string, git: RefGitRunner | undefined): Promise<{ edit: StoredEdit; conflict: boolean; gone: boolean; notUtf8: boolean }[]> {
  const { ref } = reading
  if (ref === null) return []
  const edits = readEpicEdits(dataDir).edits.flatMap((edit) => {
    const rel = repoPathOf(reading, edit.path)
    return rel === null ? [] : [{ edit, rel }]
  })
  const mains = await mainFiles(
    ref,
    edits.map(({ rel }) => rel),
    git,
  )
  return edits.flatMap(({ edit, rel }) => {
    const main = mains.get(rel)
    return main !== undefined && main.text === edit.text ? [] : [{ edit, conflict: main === undefined || main.blob !== edit.base, gone: main === undefined, notUtf8: main !== undefined && main.blob === edit.base && !main.utf8 }]
  })
}

export const BINARY = /\.(?:png|jpe?g|gif|webp|avif|bmp|ico|pdf|zip|gz)$/iu

/** The text of one material (`epic.material`): inside the boundary, from the source of the mode, at most 1 MB; with what the editor needs. */
export async function readMaterial(root: string, path: string, deps: EpicDeps, epic: string, dataDir: string | null = null): Promise<EpicFile> {
  return fileOf(await readingFor(root, deps), epic, path, deps.git, dataDir)
}

/**
 * One file of the boundary as the overview shows it and the editor edits it (ticket 10). Full mode: main's text, or
 * the unsaved edit kept in the data folder over it ("not in main yet"; both versions when main changed the file after
 * the edit's version; the edit alone when main no longer has the file); the version is the blob of main the text shown
 * is based on and the hash of the edit. Silent mode: the file on disk, its version the SHA-256 of its bytes and its mtime.
 */
export async function fileOf(reading: Reading, epic: string, path: string, git: RefGitRunner | undefined, dataDir: string | null): Promise<EpicFile> {
  const outside = (): Error => new Error(`${path} is outside the Tickets root and the Workflow folder`)
  if (!paths.isAbsolute(path) || !insideBoundary(reading.places, paths.resolve(path), paths)) throw outside()
  if (BINARY.test(path)) throw new Error(`${path} is not a text file`)
  const { ref } = reading
  const kept = dataDir === null ? { edits: [], kept: [] } : readEpicEdits(dataDir)
  if (ref !== null) {
    const resolved = paths.resolve(path)
    const rel = repoPathOf(reading, resolved)
    if (rel === null) throw outside()
    const main = (await mainFiles(ref, [rel], git)).get(rel) ?? null
    const edit = kept.edits.find((each) => each.path === resolved) ?? null
    if (main === null && edit === null) throw new Error(notInMain(path))
    if (main !== null && looksBinary(main.text)) throw new Error(`${path} is not a text file`)
    const readOnly = readOnlyReason(reading, epic, resolved)
    // Undo stays with a file that is not UTF-8 text: it takes away an edit an earlier worfy kept of it.
    return { path: resolved, ...overMain(main, edit, readOnly), undo: readOnly === null && kept.kept.some((each) => each.mode === 'full' && each.path === resolved) }
  }
  if (reading.allowed.length === 0) throw outside()
  const real = await resolveProjectFile(reading.allowed[0]!, path, reading.allowed)
  const info = await stat(real)
  if (!info.isFile()) throw new Error(`${path} is not a file`)
  if (info.size > EPIC_FILE_MAX) throw new Error(`${path} is larger than ${EPIC_FILE_MAX} bytes`)
  const bytes = await readFile(real)
  const text = bytes.toString('utf8')
  if (looksBinary(text)) throw new Error(`${path} is not a text file`)
  const readOnly = readOnlyReason(reading, epic, real) ?? (decodeText(bytes) === null ? NOT_UTF8 : null)
  return {
    path: real,
    text,
    version: readOnly === null ? diskVersion(bytes, info.mtimeMs) : null,
    readOnly,
    pending: null,
    undo: readOnly === null && silentUndo(kept.kept, real, bytes) !== null,
  }
}

export const notInMain = (path: string): string => `${path} is no file of the main branch, or is larger than ${EPIC_FILE_MAX} bytes`

/** A file of main: its text and its blob. */
export interface MainFile {
  text: string
  blob: string
  /** False when its bytes are no UTF-8: `text` was read with loss, and is not the file. */
  utf8: boolean
}

/** Whether `text`, decoded from the bytes of `blob`, is those bytes: false when they are no UTF-8. */
export const isWhole = (text: string, blob: string): boolean => blobId(text, blob) === blob

/** The text and the blob of each of `rels` (paths in the repository) in the commit read; a path that is no file of it, or too large, is left out. */
export async function mainFiles(ref: MainRef, rels: readonly string[], git: RefGitRunner | undefined): Promise<Map<string, MainFile>> {
  const found = new Map<string, MainFile>()
  if (rels.length === 0) return found
  const texts = await refTree(ref, '', rels, git).texts(rels, EPIC_FILE_MAX)
  for (const [rel, blob] of await blobsOf(ref, rels, git)) {
    const text = texts.get(rel)
    if (text !== undefined) found.set(rel, { text, blob, utf8: isWhole(text, blob) })
  }
  return found
}

/** The object of each of `rels` (paths in the repository) in the commit read; one that is not in it is left out. */
async function blobsOf(ref: MainRef, rels: readonly string[], git: RefGitRunner | undefined): Promise<Map<string, string>> {
  const blobs = new Map<string, string>()
  // `<mode> <type> <oid>\t<path>`
  const listed = await (git ?? runGit)(ref.top, ['--literal-pathspecs', 'ls-tree', '-z', '--full-tree', ref.sha, '--', ...rels])
  for (const record of listed.split('\0')) {
    const tab = record.indexOf('\t')
    const oid = tab === -1 ? undefined : record.slice(0, tab).split(' ')[2]
    if (oid !== undefined) blobs.set(record.slice(tab + 1), oid)
  }
  return blobs
}

/** The mark of an unsaved edit in the version of its file: the hash of its text; null for none. */
export const editMark = (edit: Pick<StoredEdit, 'text'> | null): string | null => (edit === null ? null : sha256(Buffer.from(edit.text, 'utf8')))

/**
 * What the overview shows of a file of main with the unsaved edit kept for it: the edit, marked, when main does not
 * have its text yet; main's text otherwise (an edit main now has is no longer unsaved). `main` is null when main no
 * longer has the file: the edit is shown as `gone`, and without one there is nothing to show or to edit. A file that is
 * not UTF-8 text is read only, with its version for Undo.
 */
export function overMain(main: MainFile | null, edit: StoredEdit | null, readOnly: string | null): Pick<EpicFile, 'text' | 'version' | 'pending' | 'readOnly'> {
  const reason = readOnly ?? (main !== null && !main.utf8 ? NOT_UTF8 : null)
  if (edit !== null && edit.text !== main?.text) {
    return {
      text: edit.text,
      version: readOnly === null ? { kind: 'main', blob: edit.base, edit: editMark(edit) } : null,
      readOnly: reason,
      pending: main === null ? { base: edit.base, main: null, gone: true } : { base: edit.base, main: edit.base === main.blob ? null : { text: main.text, blob: main.blob } },
    }
  }
  if (main === null) return { text: '', version: null, readOnly: readOnly ?? 'the main branch has no such file any more', pending: null }
  return { text: main.text, version: readOnly === null ? { kind: 'main', blob: main.blob, edit: null } : null, readOnly: reason, pending: null }
}

/** What the editor needs of a file, without its text. */
function stateOf(file: EpicFile): Omit<EpicFile, 'text'> {
  return { path: file.path, version: file.version, readOnly: file.readOnly, pending: file.pending, undo: file.undo }
}

export const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

/** The version of a file on disk: the SHA-256 of its bytes and its mtime. */
export function diskVersion(bytes: Buffer, mtimeMs: number): EditVersion {
  return { kind: 'disk', sha256: sha256(bytes), mtimeMs }
}

/**
 * The newest version kept of a file of Silent mode when Undo may put it back: only while the file's bytes are still
 * the ones worfy wrote over it. Null otherwise — nothing kept, or bin/ticket or an agent wrote the file since.
 */
export function silentUndo(kept: readonly KeptVersion[], path: string, bytes: Buffer): KeptVersion | null {
  const newest = kept.findLast((each) => each.mode === 'silent' && each.path === path)
  return newest?.mode === 'silent' && newest.wrote === sha256(bytes) ? newest : null
}

const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf])

/** The text of UTF-8 bytes without the BOM, and the BOM; null when the bytes are not UTF-8. */
export function decodeText(bytes: Buffer): { bom: Buffer; text: string } | null {
  const bom = bytes.subarray(0, 3).equals(UTF8_BOM) ? UTF8_BOM : Buffer.alloc(0)
  try {
    return { bom, text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(bom.length)) }
  } catch {
    return null
  }
}

/** The documents that are not product code (ADR-0123, point 3): markdown and plain text. */
const DOCUMENT = /\.(?:md|markdown|txt)$/iu

/**
 * Why a file inside the read boundary cannot be edited; null when it can (ADR-0123, point 3): the files of the Epic
 * folder and the documents can, product code cannot. Silent mode: a file of a repository of the Project never (ADR-0005).
 * Full mode: only over a commit of main, which the unsaved edit names as its version.
 */
export function readOnlyReason(reading: Reading, epic: string, path: string): string | null {
  const { layout } = reading
  if (layout.mode === 'silent') {
    const repositories = [...layout.repos.map((repo) => repo.path), ...(liesIn(layout.root, layout.workflowFolder, paths) ? [] : [layout.root])]
    if (repositories.some((repo) => liesIn(repo, path, paths))) return 'a file of a repository of the Project: worfy writes nothing there'
  } else if (reading.ref === null) return 'the main branch does not resolve: an unsaved edit is kept with the commit of main it is made on'
  if (liesIn(paths.join(layout.ticketsRoot, epic), path, paths) || DOCUMENT.test(path)) return null
  return 'a file of product code: code changes through a Ticket, with its tests and the gate'
}

/** How far into a file a NUL byte is looked for, as git's own binary check does. */
const BINARY_PROBE = 8000

/**
 * A file with a NUL byte near its start is binary whatever its extension (`.heic`, `.mp4`, `.docx`; review of PR
 * #2811): text files hold none. UTF-8 decoding keeps a NUL as U+0000.
 */
export function looksBinary(text: string): boolean {
  return text.slice(0, BINARY_PROBE).includes('\0')
}

// ── a picture and a PDF in place (ticket 07) ─────────────────────────────────

/**
 * The bytes of one file of the boundary, at most `max`, from the source of the mode — the same boundary as fileOf:
 * the commit of main in Full mode (its size is known before a byte is read; a link is no file), the real file on disk
 * in Silent mode (symlinks resolved against the places). `path` is the file's own: the real one on disk.
 */
export async function bytesOf(reading: Reading, path: string, max: number, git: RefGitRunner | undefined, cat: CatFileRunner = catFile): Promise<{ path: string; bytes: Buffer }> {
  const outside = (): Error => new Error(`${path} is outside the Tickets root and the Workflow folder`)
  const tooLarge = (): Error => new Error(`${path} is larger than ${max} bytes`)
  if (!paths.isAbsolute(path) || !insideBoundary(reading.places, paths.resolve(path), paths)) throw outside()
  const { ref } = reading
  if (ref !== null) {
    const resolved = paths.resolve(path)
    const rel = repoPathOf(reading, resolved)
    if (rel === null) throw outside()
    const listed = await (git ?? runGit)(ref.top, ['--literal-pathspecs', 'ls-tree', '-l', '-z', '--full-tree', ref.sha, '--', rel]).catch(() => '')
    // `<mode> <type> <oid> <size>\t<path>`, the size padded with spaces.
    const record = listed.split('\0').find((each) => each.slice(each.indexOf('\t') + 1) === rel && each.includes('\t'))
    const [mode, type, oid, size] = record === undefined ? [] : record.slice(0, record.indexOf('\t')).trim().split(/\s+/u)
    if (type !== 'blob' || mode === '120000' || oid === undefined || !/^[0-9a-f]+$/u.test(oid)) throw new Error(`${path} is no file of the main branch`)
    if (!(Number(size) <= max)) throw tooLarge()
    const [bytes] = parseCatFile(await cat(ref.top, `${oid}\n`), 1)
    if (bytes == null) throw new Error(`${path} is no file of the main branch`)
    if (bytes.length > max) throw tooLarge()
    return { path: resolved, bytes: Buffer.from(bytes) }
  }
  if (reading.allowed.length === 0) throw outside()
  const real = await resolveProjectFile(reading.allowed[0]!, path, reading.allowed)
  const info = await stat(real)
  if (!info.isFile()) throw new Error(`${path} is not a file`)
  if (info.size > max) throw tooLarge()
  const bytes = await readFile(real)
  // The file may have grown between the two calls.
  if (bytes.length > max) throw tooLarge()
  return { path: real, bytes }
}

/** The reading of the commit the window's model was read from (as readMaterial). */
async function readingFor(root: string, deps: EpicDeps): Promise<Reading> {
  const model = await deps.model(root)
  const sha = model?.source?.ref != null && model.source.sha !== null ? model.source.sha : null
  return readingOf(root, deps, sha)
}

/**
 * Whether `bytes` start as a picture of `mediaType` does (its signature: PNG, JPEG, GIF, WebP, AVIF, BMP), or, for an
 * SVG, are text with an `<svg` element. The window shows only what its extension and its bytes agree on.
 */
export function bytesArePicture(mediaType: string, bytes: Buffer): boolean {
  const ascii = (from: number, to: number): string => bytes.subarray(from, to).toString('latin1')
  switch (mediaType) {
    case 'image/png':
      return bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    case 'image/jpeg':
      return bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
    case 'image/gif':
      return ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a'
    case 'image/webp':
      return ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP'
    case 'image/avif':
      return ascii(4, 8) === 'ftyp' && ['avif', 'avis'].includes(ascii(8, 12))
    case 'image/bmp':
      return ascii(0, 2) === 'BM'
    case 'image/svg+xml': {
      const text = bytes.toString('utf8')
      return !looksBinary(text) && /<svg[\s>/]/iu.test(text)
    }
    default:
      return false
  }
}

/** One picture of the Epic's materials (`epic.image`): its bytes as base64 with the media type of its extension and of the real file's. */
export async function readPicture(root: string, path: string, deps: EpicDeps): Promise<{ path: string; mediaType: string; data: string }> {
  const asked = pictureTypeOf(path)
  if (asked === null) throw new Error(`${path} is not a picture worfy shows`)
  const file = await bytesOf(await readingFor(root, deps), path, EPIC_PICTURE_MAX, deps.git)
  // A link named `.png` to a text is no picture, nor is a file whose bytes are not those of its kind.
  if (pictureTypeOf(file.path) !== asked || !bytesArePicture(asked, file.bytes)) throw new Error(`${path} is not a picture worfy shows`)
  return { path: file.path, mediaType: asked, data: file.bytes.toString('base64') }
}

/** A PDF starts with `%PDF-` within its first kilobyte. */
const PDF_HEADER_WITHIN = 1024

/** One PDF of the Epic's materials (`epic.pdf.open`): its bytes, when it is a `.pdf` and they are a PDF's. */
export async function readPdf(root: string, path: string, deps: EpicDeps): Promise<{ path: string; bytes: Buffer }> {
  if (!PDF_NAME.test(path)) throw new Error(`${path} is not a PDF`)
  const file = await bytesOf(await readingFor(root, deps), path, EPIC_PDF_MAX, deps.git)
  if (!PDF_NAME.test(file.path) || !file.bytes.subarray(0, PDF_HEADER_WITHIN).includes('%PDF-')) throw new Error(`${path} is not a PDF`)
  return file
}

// ── a prototype in the viewer (ticket 08) ───────────────────────────────────

/**
 * A prototype `.html` of the Epic's materials as the prototype viewer serves it (src/main/results/prototype-viewer.ts;
 * ADR-0121, Amendment of 2026-12-09): the prototype at `path` and the files of its folder and of the folders under it,
 * each read by bytesOf — inside the read boundary, from the commit of main the window's model was read from in Full mode
 * (the same commit for every file of one viewer) and from the Workflow folder on disk in Silent mode. A file whose real
 * path is not inside the prototype's own folder — a link to elsewhere, inside the boundary or not — is none, and in
 * Full mode a link is no file at all. Throws when `path` is no prototype of the boundary.
 */
export async function materialPrototype(root: string, path: string, deps: EpicDeps): Promise<MaterialPrototype> {
  const notPrototype = (): Error => new Error(`${path} is not a prototype`)
  if (!isPrototypeFile(nativePath.basename(path))) throw notPrototype()
  const reading = await readingFor(root, deps)
  const page = await bytesOf(reading, path, PROTOTYPE_FILE_LIMIT_BYTES, deps.git)
  // Joined below the folder as named; checked against the folder as it really is (Silent mode: links resolved).
  const folder = paths.dirname(paths.resolve(path))
  const realFolder = reading.ref === null ? await realpath(folder) : folder
  if (paths.dirname(page.path) !== realFolder || !isPrototypeFile(nativePath.basename(page.path))) throw notPrototype()
  return {
    name: nativePath.basename(page.path),
    read: async (parts, max) => {
      if (parts.length === 0 || parts.some((part) => part === '' || part.startsWith('.') || /[/\\\0]/u.test(part))) return null
      try {
        const file = await bytesOf(reading, paths.join(folder, ...parts), max, deps.git)
        return liesIn(realFolder, file.path, paths) ? file.bytes : null
      } catch {
        return null
      }
    },
  }
}

/** The prototype at `path` of Project `projectId`'s materials, read by the app's deps: what the viewer's `material` asks. */
export function appMaterialPrototype(projectId: string, path: string): Promise<MaterialPrototype> {
  return materialPrototype(projectStore().get(projectId).path, path, appDeps)
}

/**
 * The text of an Epic's spec, of the commit its Tickets were read from or of the folder (worfy-mobile ticket 17); null
 * without one, and for one larger than EPIC_FILE_MAX. The other files of the Epic are not read.
 */
export async function epicSpec(root: string, epic: string, deps: EpicDeps = appDeps): Promise<string | null> {
  const reading = await readingFor(root, deps)
  const { ref } = reading
  const name = `${epic}/spec.md`
  if (ref !== null) return (await refTree(ref, ref.ticketsRel, [name], deps.git).texts([name], EPIC_FILE_MAX)).get(name) ?? null
  const real = await onDisk(reading, paths.join(reading.layout.ticketsRoot, epic, 'spec.md'))
  return real === null || (await stat(real)).size > EPIC_FILE_MAX ? null : readFile(real, 'utf8')
}

// ── the watch of an open overview ────────────────────────────────────────────

/** The quiet time before a change is reported: a save is often several events. */
export const EPIC_CHANGE_DELAY_MS = 200

export interface EpicSubscriber {
  readonly id: ClientId
  send(change: { projectId: string; epic: string }): void
}

/** What a watch of one folder is to EpicWatches: LinkSafeWatch, a stand-in in tests. */
export interface FolderWatch {
  start(): Promise<unknown>
  close(): Promise<void>
}

/** Makes the watch of one folder; LinkSafeWatch by default. */
export type FolderWatchMaker = (options: LinkSafeWatchOptions) => FolderWatch

/** On a Mac by folders alone: the disk of a file watched by itself, pulled out, ends worfy (workflow/folder-watch.ts). */
const linkSafeWatch: FolderWatchMaker = (options) => (process.platform === 'darwin' ? foldersOnly(options) : new LinkSafeWatch(options))

interface OpenWatch {
  stops: (() => void | Promise<void>)[]
  timer: ReturnType<typeof setTimeout> | null
  closed: boolean
}

/**
 * The watches of open overviews, one per window, Project and Epic. In Full mode with the commit of main read, a move
 * of the main branch is the change (the workflow watcher fetches and reports it, main-ref.ts); otherwise the Epic's
 * folder on disk is watched whole, and the folder of each material found outside it for that file — the watch reads
 * every link before anything follows it (link-safe-watch.ts). When the spec or a Ticket changes, what is watched is
 * worked out again: a new link may name a new material.
 */
export class EpicWatches {
  private readonly open = new Map<string, OpenWatch>()
  /**
   * The calls of one window, Project and Epic run one after another (review of PR #2811): a second `epic.watch`, an
   * `epic.unwatch` or a window gone while a start still runs waits for it, so no watch of a start is left unowned.
   */
  private readonly queues = new Map<string, Promise<void>>()

  constructor(
    private readonly deps: EpicDeps,
    private readonly delayMs: number = EPIC_CHANGE_DELAY_MS,
    private readonly makeWatch: FolderWatchMaker = linkSafeWatch,
  ) {}

  private static key(id: ClientId, projectId: string, epic: string): string {
    return `${String(id)}\0${projectId}\0${epic}`
  }

  /** Runs `job` after the calls of `key` before it, whether they worked or not. */
  private enqueue<T>(key: string, job: () => Promise<T>): Promise<T> {
    const before = this.queues.get(key) ?? Promise.resolve()
    const run = before.then(job)
    const settled = run.then(
      () => undefined,
      () => undefined,
    )
    this.queues.set(key, settled)
    void settled.then(() => {
      if (this.queues.get(key) === settled) this.queues.delete(key)
    })
    return run
  }

  /** Starts sending `subscriber` the changes of the overview of `epic`; true once it is watched (again). */
  watch(root: string, projectId: string, epic: string, subscriber: EpicSubscriber): Promise<boolean> {
    const key = EpicWatches.key(subscriber.id, projectId, epic)
    return this.enqueue(key, async () => {
      await this.stop(key)
      const entry: OpenWatch = { stops: [], timer: null, closed: false }
      this.open.set(key, entry)
      try {
        return await this.start(entry, root, projectId, epic, subscriber)
      } catch (error) {
        if (this.open.get(key) === entry) await this.stop(key)
        throw error
      }
    })
  }

  /**
   * Keeps the close of a watch just opened with the entry; closes it at once when the entry was closed meanwhile.
   * False then: the start goes no further.
   */
  private static async adopt(entry: OpenWatch, close: () => void | Promise<void>): Promise<boolean> {
    if (!entry.closed) {
      entry.stops.push(close)
      return true
    }
    await close()
    return false
  }

  private async start(entry: OpenWatch, root: string, projectId: string, epic: string, subscriber: EpicSubscriber): Promise<boolean> {
    const report = (): void => {
      if (entry.closed) return
      if (entry.timer !== null) clearTimeout(entry.timer)
      entry.timer = setTimeout(() => {
        entry.timer = null
        if (!entry.closed) subscriber.send({ projectId, epic })
      }, this.delayMs)
    }
    const reading = await readingOf(root, this.deps)
    if (entry.closed) return false
    if (reading.ref !== null) {
      const resolved = nativePath.resolve(root)
      entry.stops.push(onMainRefMoved((moved) => (nativePath.resolve(moved) === resolved ? report() : undefined)))
      return true
    }
    const epicDir = paths.join(reading.places.ticketsRoot, epic)
    const outer: (() => Promise<void>)[] = []
    // One rebuild at a time, and the new watches start before the old ones close: a change made meanwhile is seen.
    let rebuilding: Promise<void> = Promise.resolve()
    // Kept before any watch opens: a close of the entry waits for a rebuild that runs and closes what it opened.
    entry.stops.push(async () => {
      await rebuilding
      for (const stop of outer.splice(0)) await stop()
    })
    const watchOutside = (): Promise<void> =>
      (rebuilding = rebuilding.then(async () => {
        const read = await readEpic(root, epic, this.deps).catch(() => null)
        if (read === null || entry.closed) return
        const byFolder = new Map<string, Set<string>>()
        for (const material of read.materials) {
          if (!material.found || material.path === null || liesIn(epicDir, material.path, paths)) continue
          const folder = paths.dirname(material.path)
          byFolder.set(folder, (byFolder.get(folder) ?? new Set()).add(material.path))
        }
        const next: (() => Promise<void>)[] = []
        for (const [folder, files] of byFolder) next.push(await this.watchFolder(folder, reading.allowed, (path) => files.has(path), report))
        const old = outer.splice(0, outer.length, ...next)
        for (const stop of entry.closed ? [...old, ...outer.splice(0)] : old) await stop()
      }).catch((error: unknown) => console.warn(`[epic] watching the materials of ${epic} failed`, error)))
    const own = (path: string): boolean => {
      const rel = slashed(epicDir, path)
      return rel === 'spec.md' || ISSUE.test(rel)
    }
    const folder = await this.watchFolder(epicDir, reading.allowed, () => true, (path) => {
      report()
      if (own(path)) void watchOutside()
    })
    if (!(await EpicWatches.adopt(entry, folder))) return false
    await watchOutside()
    return !entry.closed
  }

  private async watchFolder(folder: string, allowed: readonly string[], wanted: (path: string) => boolean, onChange: (path: string) => void): Promise<() => Promise<void>> {
    const watch = this.makeWatch({
      root: folder,
      allowed,
      paths,
      enter: (path) => path === folder,
      wanted,
      onChange,
      onError: (error) => console.warn(`[epic] watching ${folder} failed`, error),
    })
    try {
      await watch.start()
    } catch (error) {
      await watch.close()
      throw error
    }
    return () => watch.close()
  }

  /** Closes the entry of `key` and every watch it holds; false when there was none. Runs in the queue of `key`. */
  private async stop(key: string): Promise<boolean> {
    const entry = this.open.get(key)
    if (entry === undefined) return false
    this.open.delete(key)
    entry.closed = true
    if (entry.timer !== null) clearTimeout(entry.timer)
    for (const stop of entry.stops.splice(0)) await stop()
    return true
  }

  /** Stops the watch of `epic` for the subscriber, after a start of it that still runs; false when there was none. */
  unwatch(projectId: string, epic: string, id: ClientId): Promise<boolean> {
    const key = EpicWatches.key(id, projectId, epic)
    return this.enqueue(key, () => this.stop(key))
  }

  /** Stops the watches whose key passes `which`, open or still starting. */
  private async stopAll(which: (key: string) => boolean): Promise<void> {
    const keys = new Set([...this.open.keys(), ...this.queues.keys()].filter(which))
    await Promise.all([...keys].map((key) => this.enqueue(key, () => this.stop(key))))
  }

  /** Stops every watch of a subscriber, e.g. when its window is gone, those still starting too. */
  drop(id: ClientId): Promise<void> {
    const prefix = `${String(id)}\0`
    return this.stopAll((key) => key.startsWith(prefix))
  }

  closeAll(): Promise<void> {
    return this.stopAll(() => true)
  }
}

/** The handlers over the given deps, watches and PDF viewers; the app's below. */
export function epicHandlers(deps: EpicDeps, watches: EpicWatches = new EpicWatches(deps), pdfViewers: () => Pick<PdfViewers, 'show' | 'close'> = appPdfViewers): HandlerModule {
  const holders = new ClientHolders((id) => void watches.drop(id))
  const rootOf = (projectId: string): string => projectStore().get(projectId).path
  return [
    defineHandler(epicRead, ({ projectId, epic }) => readEpic(rootOf(projectId), epic, deps, projectStore().dataDir(projectId))),
    defineHandler(epicMaterial, ({ projectId, epic, path }) => readMaterial(rootOf(projectId), path, deps, epic, projectStore().dataDir(projectId))),
    defineHandler(epicImage, ({ projectId, path }) => readPicture(rootOf(projectId), path, deps)),
    defineHandler(epicPdfOpen, async ({ projectId, path }, { event }) => {
      const pdf = await readPdf(rootOf(projectId), path, deps)
      // The window may have gone while the file was read: show refuses then.
      return pdfViewers().show(event.sender, { name: nativePath.basename(pdf.path), bytes: pdf.bytes })
    }),
    defineHandler(epicPdfClose, ({ token }, { event }) => ({ closed: pdfViewers().close(event.sender, token) })),
    defineHandler(epicWatch, async ({ projectId, epic }, { event }) => {
      const client = clientOf(event)
      if (client === undefined || !holders.hold(client)) throw new Error('epic.watch: the call came from no live client')
      const subscriber: EpicSubscriber = {
        id: client.id,
        send: (change) => {
          if (!client.isDestroyed()) emit(client, epicChanged, change)
        },
      }
      return { watching: await watches.watch(rootOf(projectId), projectId, epic, subscriber) }
    }),
    defineHandler(epicUnwatch, async ({ projectId, epic }, { event }) => {
      const client = clientOf(event)
      return { closed: client === undefined ? false : await watches.unwatch(projectId, epic, client.id) }
    }),
  ]
}

/** The app's: the layouts' cache and the workflow hub's model, imported when first asked. */
const appDeps: EpicDeps = {
  layout: (root) => projectLayouts().get(root),
  model: async (root) => (await import('./workflow')).workflowHub.model(root),
}

let pdfViewers: PdfViewers | undefined

/** The app's PDF viewers, made when a window first opens a PDF: on the session of PDF_PARTITION. */
export function appPdfViewers(): PdfViewers {
  if (pdfViewers === undefined) {
    pdfViewers = new PdfViewers({ session: () => session.fromPartition(PDF_PARTITION) })
    installPdfViewers(pdfViewers)
  }
  return pdfViewers
}

export default epicHandlers(appDeps) satisfies HandlerModule
