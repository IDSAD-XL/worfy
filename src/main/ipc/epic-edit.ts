// The edit channel of the Epic overview (src/shared/ipc/epic-edit.ts; worfy-epic-overview ticket 10; ADR-0123, points
// 3–8): a person's edit of one section of a document, and its Undo.
//
// Full mode. The edit is kept in worfy's data folder (src/main/storage/epic-edits.ts) with the blob of main it is made
// on; the repository and its checkout are never written (ADR-0005, ADR-0107). An edit made on a version main has
// moved past, or no longer has, is kept too: the read channel then shows both versions, and nothing is overwritten. The
// version a window gives back names the unsaved edit it was shown too: over another window's edit of the same section
// nothing is kept, as in Silent mode (worfy-polish ticket 410). «Discard» takes an unsaved edit away whole, its file on
// main or not.
//
// Silent mode. The edit is the write of the file in the Workflow folder, and only while the file is the version that
// was read (the SHA-256 of its bytes and its mtime): bin/ticket and the agents write these files too. The write goes
// through a temporary file in the same folder and a rename, as bin/ticket's; the version is checked once more just
// before the rename. An edit or an Undo of a Ticket runs under the lock bin/ticket writes under (workflow/ticket-lock.ts);
// an agent that edits the file by hand takes none, so for it the check narrows the race and cannot close it (ADR-0123).
//
// In both modes the version before each edit or write is kept in the data folder, and Undo puts the newest back the
// same way (in Silent mode after the same check). What may be edited, and a Ticket's header, which bin/ticket alone
// writes: src/main/ipc/epic.ts (readOnlyReason) and src/shared/workflow/section-edit.ts.
//
// «Save» of Full mode (ticket 11; ADR-0123, point 5): every unsaved edit of the Project goes to its Orchestrator in one
// message through the save signal (src/main/product/save-signal.ts), which commits them to a branch from main with a
// docs PR. An edit whose file main changed after its version is named apart and stays; an edit main carries — now, or
// after its version and before main changed the file again — leaves the data folder. Silent mode has nothing to save: «Done» wrote.
//
// The reads go through the read channel's reader (src/main/ipc/epic.ts), not a second one. No model call, no GitHub.
import { chmod, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { epicDiscard, epicEdit, epicSave, epicUndo, NOT_UTF8, type EditVersion, type EpicFile, type EpicSaveAnswer } from '../../shared/ipc/epic-edit'
import { insideBoundary, liesIn } from '../../shared/workflow/epic-materials'
import { editSection, sectionText, type SectionEditRefusal } from '../../shared/workflow/section-edit'
import { appSaveSignal, blobId, mainChanges, type MainChange, type OverviewSave, type SaveSignal } from '../product/save-signal'
import { projectStore } from '../projects/store'
import { readEpicEdits, writeEpicEdits, type EpicEdits, type KeptVersion, type StoredEdit } from '../storage/epic-edits'
import { removeFile } from '../storage/remove'
import { layoutFailure, projectLayouts } from '../workflow/folder'
import { mainBranch, resolveSource, runGit, type MainRef, type RefGitRunner } from '../workflow/main-ref'
import { withTicketLock } from '../workflow/ticket-lock'
import { BINARY, decodeText, diskVersion, editMark, EPIC_FILE_MAX, isWhole, mainFiles, notInMain, overMain, paths, readingOf, readOnlyReason, repoPathOf, sha256, silentUndo, type EpicDeps, type MainFile, type Reading } from './epic'
import { defineHandler, type HandlerModule } from './index'
import { resolveProjectFile } from './shell'

/** What an edit, an Undo or a Discard is asked. */
interface Target {
  epic: string
  path: string
  version: EditVersion
}

/** What an edit is asked: the section `heading`, its new `text`, and the text it had when the window read it. */
interface SectionTarget extends Target {
  heading: string
  text: string
  was?: string | undefined
}

const lf = (text: string): string => text.replace(/\r\n?/gu, '\n')

const REFUSALS: Record<SectionEditRefusal, string> = {
  'no-section': 'the file has no section with that heading',
  ambiguous: 'the file has more than one section with that heading',
  header: 'the edit would change the header of the Ticket, which only bin/ticket writes',
}

const notUtf8 = (path: string): Error => new Error(`${path} cannot be edited: ${NOT_UTF8}`)
const changedOnDisk = (path: string): Error => new Error(`${path} changed on disk since it was read: nothing was written; read it again to see both versions`)
/** The same of an unsaved edit of Full mode; the window tells both by «since it was read» (SectionEditor.tsx). */
const changedEdit = (path: string): Error => new Error(`${path}: the unsaved edit changed since it was read: nothing was kept or taken away; read it again to see both versions`)

/** The edits of one Project run one after another: each reads and writes the Project's epic-edits.json. */
const queues = new Map<string, Promise<unknown>>()

function serially<T>(key: string, job: () => Promise<T>): Promise<T> {
  const run = (queues.get(key) ?? Promise.resolve()).then(job, job)
  const settled = run.catch(() => undefined)
  queues.set(key, settled)
  void settled.then(() => {
    if (queues.get(key) === settled) queues.delete(key)
  })
  return run
}

/** Where the file lies and whether it may be edited; throws a refusal otherwise. */
async function editable(reading: Reading, target: Target): Promise<{ path: string; ticket: boolean }> {
  const { places } = reading
  if (!paths.isAbsolute(target.path) || !insideBoundary(places, paths.resolve(target.path), paths)) throw new Error(`${target.path} is outside the Tickets root and the Workflow folder`)
  if (BINARY.test(target.path)) throw new Error(`${target.path} is not a text file`)
  let path = paths.resolve(target.path)
  if (reading.ref === null) {
    if (reading.allowed.length === 0) throw new Error(`${target.path} is outside the Tickets root and the Workflow folder`)
    path = await resolveProjectFile(reading.allowed[0]!, path, reading.allowed)
  }
  const reason = readOnlyReason(reading, target.epic, path)
  if (reason !== null) throw new Error(`${target.path} cannot be edited: ${reason}`)
  const inTickets = liesIn(places.ticketsRoot, path, paths) ? paths.relative(places.ticketsRoot, path).split(paths.sep) : []
  return { path, ticket: inTickets.length === 3 && inTickets[1] === 'issues' && inTickets[2]!.endsWith('.md') }
}

function edited(file: string, heading: string, text: string, ticket: boolean, path: string): string {
  const result = editSection(file, heading, text, { ticket })
  if (!result.ok) throw new Error(`${path}: ${REFUSALS[result.reason]}`)
  return result.text
}

// ── Full mode: the data folder ───────────────────────────────────────────────

/** The file of main the edit is over, null when main has none (any more), and the unsaved edit the overview shows over it. */
async function shownOf(reading: Reading & { ref: MainRef }, path: string, state: EpicEdits, git: RefGitRunner | undefined): Promise<{ rel: string; main: MainFile | null; current: StoredEdit | null }> {
  const rel = repoPathOf(reading, path)
  if (rel === null) throw new Error(notInMain(path))
  const main = (await mainFiles(reading.ref, [rel], git)).get(rel) ?? null
  // An edit main now has is no longer unsaved.
  return { rel, main, current: state.edits.find((each) => each.path === path && each.text !== main?.text) ?? null }
}

/** Whether the window that gives `version` was shown another unsaved edit than `current`. A worfy before ticket 410 does not say. */
const sawAnother = (version: EditVersion & { kind: 'main' }, current: StoredEdit | null): boolean => version.edit !== undefined && version.edit !== editMark(current)

function mainVersion(target: Target): EditVersion & { kind: 'main' } {
  if (target.version.kind !== 'main') throw new Error(`${target.path}: the version given is not one of the main branch`)
  return target.version
}

/** The text of a blob of the repository: the version of main an edit was made on. */
async function blobText(ref: MainRef, blob: string, git: RefGitRunner | undefined): Promise<string | null> {
  return (git ?? runGit)(ref.top, ['cat-file', 'blob', blob]).catch(() => null)
}

function fullAnswer(path: string, main: MainFile | null, edit: StoredEdit | null, state: EpicEdits): EpicFile {
  return { path, ...overMain(main, edit, null), undo: state.kept.some((each) => each.mode === 'full' && each.path === path) }
}

async function editFull(reading: Reading & { ref: MainRef }, dataDir: string, target: SectionTarget, git: RefGitRunner | undefined): Promise<EpicFile> {
  const { path, ticket } = await editable(reading, target)
  const version = mainVersion(target)
  const state = readEpicEdits(dataDir)
  const { rel, main, current } = await shownOf(reading, path, state, git)
  if (main !== null && !main.utf8) throw notUtf8(target.path)
  let base: { text: string; blob: string }
  if (sawAnother(version, current) || (current !== null && version.blob !== current.base)) {
    // Another window kept, undid or discarded an edit since this one read the file. The edit goes over the text of now
    // only while its section is still the one that was read there.
    const now = current === null ? main : { text: current.text, blob: current.base }
    const section = now === null ? null : sectionText(now.text, target.heading)
    if (now === null || section === null || target.was === undefined || lf(section) !== lf(target.was)) throw changedEdit(target.path)
    base = now
  } else if (current !== null) base = { text: current.text, blob: current.base }
  else if (version.blob === main?.blob) base = main
  else {
    // Made on a version main has moved past, or of a file main no longer has: kept over that version, and the read says so.
    const text = await blobText(reading.ref, version.blob, git)
    if (text === null) throw new Error(`${target.path}: the version ${version.blob} is no blob of the repository`)
    if (!isWhole(text, version.blob)) throw notUtf8(target.path)
    base = { text, blob: version.blob }
  }
  const text = edited(base.text, target.heading, target.text, ticket, target.path)
  const next: StoredEdit | null = text === main?.text && base.blob === main.blob ? null : { path, repoPath: rel, base: base.blob, text, at: new Date().toISOString() }
  const after: EpicEdits = {
    edits: [...state.edits.filter((each) => each.path !== path), ...(next === null ? [] : [next])],
    kept: [...state.kept, { mode: 'full', path, edit: current, at: new Date().toISOString() }],
  }
  writeEpicEdits(dataDir, after)
  return fullAnswer(path, main, next, after)
}

async function undoFull(reading: Reading & { ref: MainRef }, dataDir: string, target: Target, git: RefGitRunner | undefined): Promise<EpicFile> {
  const { path } = await editable(reading, target)
  const state = readEpicEdits(dataDir)
  const { main, current } = await shownOf(reading, path, state, git)
  if (sawAnother(mainVersion(target), current)) throw changedEdit(target.path)
  const at = state.kept.findLastIndex((each) => each.mode === 'full' && each.path === path)
  if (at === -1) throw new Error(`${target.path}: nothing to undo`)
  const previous = (state.kept[at] as Extract<KeptVersion, { mode: 'full' }>).edit
  const after: EpicEdits = {
    edits: [...state.edits.filter((each) => each.path !== path), ...(previous === null ? [] : [previous])],
    kept: state.kept.filter((_, index) => index !== at),
  }
  writeEpicEdits(dataDir, after)
  return fullAnswer(path, main, previous, after)
}

/** Takes the unsaved edit away; it stays among the kept versions, so Undo brings it back. */
async function discardFull(reading: Reading & { ref: MainRef }, dataDir: string, target: Target, git: RefGitRunner | undefined): Promise<EpicFile> {
  const { path } = await editable(reading, target)
  const state = readEpicEdits(dataDir)
  const { main, current } = await shownOf(reading, path, state, git)
  if (sawAnother(mainVersion(target), current)) throw changedEdit(target.path)
  if (current === null) throw new Error(`${target.path}: no unsaved edit to discard`)
  const after: EpicEdits = {
    edits: state.edits.filter((each) => each.path !== path),
    kept: [...state.kept, { mode: 'full', path, edit: current, at: new Date().toISOString() }],
  }
  writeEpicEdits(dataDir, after)
  return fullAnswer(path, main, null, after)
}

/**
 * `edits` against the commit `ref`: its files, the edits whose file it changed after their version, and whether it
 * carries an edit — has its text now, or had it after the edit's version and changed it since (the docs PR merged, then
 * main moved on).
 */
async function againstMain(
  ref: MainRef,
  edits: readonly StoredEdit[],
  git: RefGitRunner | undefined,
): Promise<{ mains: Map<string, MainFile>; moved: Set<StoredEdit>; carried: (edit: StoredEdit) => boolean }> {
  const mains = await mainFiles(
    ref,
    edits.map((edit) => edit.repoPath),
    git,
  )
  const moved = new Set(edits.filter((edit) => mains.get(edit.repoPath)?.text !== edit.text && mains.get(edit.repoPath)?.blob !== edit.base))
  const run = (args: readonly string[]): Promise<string> => (git ?? runGit)(ref.top, [...args])
  const history = moved.size === 0 ? new Map<string, MainChange[]>() : await mainChanges(run, ref.top, ref, [...new Set([...moved].map((edit) => edit.repoPath))])
  // Only main's versions after the one the edit was made on: a text main had before it (an edit back to an older text)
  // was never carried, and dropping it would lose the edit (review of PR #2836).
  const hadSince = (edit: StoredEdit): boolean => {
    const changes = history.get(edit.repoPath) ?? []
    // The last time main had it: main may have come back to an earlier version (a docs PR reverted), and what it had
    // between the two is no merge of an edit made after.
    const since = changes.findLastIndex((change) => change.after === edit.base)
    const blob = blobId(edit.text, edit.base)
    return since !== -1 && changes.slice(since + 1).some((change) => change.after === blob)
  }
  return { mains, moved, carried: (edit) => mains.get(edit.repoPath)?.text === edit.text || (moved.has(edit) && hadSince(edit)) }
}

/** The unsaved edits a move to Silent mode would take out of sight (src/main/ipc/profile-edit.ts, worfy-polish ticket 416). */
export interface EditsNotInMain {
  /** Their files in the repository; `gone`: main no longer has the file; `notUtf8`: it is not UTF-8 text, so «Save» does not send the edit. */
  files: { path: string; gone: boolean; notUtf8?: true }[]
  /**
   * The command after which the overview shows them, null when it does now: it shows none while the folder is read in
   * place of main — `local-green` with the folder on main or a Ticket's branch (`offBranch`), or no main branch found.
   */
  showWith: string | null
  /** That command takes the folder off its branch, which the move needs checked out. */
  offBranch: boolean
}

/**
 * The edits kept in `dataDir` that the main branch of the Project at `root` does not carry (Full mode). Where the folder
 * is read in place of main, they are held against its commit, and against the local main with `local-green`.
 */
export async function editsNotInMain(root: string, layoutOf: EpicDeps['layout'], dataDir: string): Promise<EditsNotInMain> {
  let { edits } = readEpicEdits(dataDir)
  const none: EditsNotInMain = { files: [], showWith: null, offBranch: false }
  if (edits.length === 0) return none
  const layout = await layoutOf(root)
  if (layout.failed) throw new Error(layoutFailure(layout))
  const source = await resolveSource(layout.root, layout, { details: false })
  const local = source.kind === 'tree' && source.reason === null
  // Silent mode, or Tickets outside the repository: no edit is over main there.
  if (layout.mode === 'silent' || (local && layout.finish !== 'local-green')) return none
  const main = await mainBranch((args) => runGit(layout.root, args).catch(() => ''), layout.mainBranch, 'local')
  const names = local ? [`refs/heads/${main.name}`, 'HEAD'] : ['HEAD']
  const refs = source.kind === 'ref' ? [source] : await commitsOf(layout.root, names)
  const gone = new Set<StoredEdit>()
  const lossy = new Set<StoredEdit>()
  for (const [index, ref] of refs.entries()) {
    const { mains, carried } = await againstMain(ref, edits, undefined)
    edits = edits.filter((edit) => !carried(edit))
    if (index > 0) continue
    for (const edit of edits) {
      const file = mains.get(edit.repoPath)
      if (file === undefined) gone.add(edit)
      else if (!file.utf8) lossy.add(edit)
    }
  }
  // Leaves every file as it is; worfy then reads the local main (main-ref.ts).
  const leave = 'git checkout --detach'
  const bring = layout.finish === 'local-green' ? `git branch ${main.name} ${main.remote}/${main.name}` : 'git fetch origin'
  return {
    files: edits.map((edit) => ({ path: edit.repoPath, gone: gone.has(edit), ...(lossy.has(edit) ? { notUtf8: true as const } : {}) })),
    showWith: source.kind === 'ref' ? null : local ? leave : bring,
    offBranch: local,
  }
}

/** The commits `names` stand for in the repository at `root`, each to read files from; a name that does not resolve is left out. */
async function commitsOf(root: string, names: readonly string[]): Promise<MainRef[]> {
  const top = (await runGit(root, ['rev-parse', '--show-toplevel'])).trim()
  const shas = await Promise.all(names.map((name) => runGit(root, ['rev-parse', '--verify', '--quiet', `${name}^{commit}`]).then((out) => out.trim(), () => '')))
  return names.flatMap((ref, index) => (shas[index] === '' ? [] : [{ kind: 'ref' as const, ref, sha: shas[index]!, committedAt: 0, top, ticketsRel: '', rootRel: '', fetchBranch: null }]))
}

/**
 * The unsaved edits as «Save» hands them over, against the newest main. An edit main carries (againstMain) leaves the
 * data folder: no conflict, nothing of it left to save. Of the rest, those whose file main changed after their version
 * are conflicts; an edit of a file that is not UTF-8 text is not sent (its text has lost bytes of the file).
 */
async function toSave(reading: Reading & { ref: MainRef }, dataDir: string, git: RefGitRunner | undefined): Promise<{ save: OverviewSave; dropped: string[]; notUtf8: string[] }> {
  const { ref } = reading
  const state = readEpicEdits(dataDir)
  const { mains, moved, carried } = await againstMain(ref, state.edits, git)
  const open = state.edits.filter((edit) => !carried(edit))
  if (open.length < state.edits.length) writeEpicEdits(dataDir, { edits: open, kept: state.kept })
  const current = open.filter((edit) => !moved.has(edit))
  const whole = (edit: StoredEdit): boolean => mains.get(edit.repoPath)?.utf8 === true
  return {
    save: {
      main: { ref: ref.ref, sha: ref.sha, fetchBranch: ref.fetchBranch },
      edits: current.filter(whole).map((edit) => ({ path: edit.repoPath, base: edit.base, text: edit.text })),
      conflicts: open.filter((edit) => moved.has(edit)).map((edit) => ({ path: edit.repoPath, base: edit.base, main: mains.get(edit.repoPath)?.blob ?? null })),
    },
    dropped: state.edits.filter(carried).map((edit) => edit.repoPath),
    notUtf8: current.filter((edit) => !whole(edit)).map((edit) => edit.repoPath),
  }
}

// ── Silent mode: the file in the Workflow folder ─────────────────────────────

/** The file's bytes and version now; a refusal when it is not the version given. */
async function checked(path: string, version: EditVersion, shown: string): Promise<{ bytes: Buffer; mode: number }> {
  const info = await stat(path)
  if (!info.isFile()) throw new Error(`${shown} is not a file`)
  if (info.size > EPIC_FILE_MAX) throw new Error(`${shown} is larger than ${EPIC_FILE_MAX} bytes`)
  const bytes = await readFile(path)
  const now = diskVersion(bytes, info.mtimeMs)
  if (version.kind !== 'disk' || now.kind !== 'disk' || version.sha256 !== now.sha256 || version.mtimeMs !== now.mtimeMs) throw changedOnDisk(shown)
  return { bytes, mode: info.mode & 0o777 }
}

let temporaryCounter = 0

/**
 * Writes `bytes` over `path` through a temporary file in the same folder and a rename, as bin/ticket does; checks the
 * version once more just before the rename. Nothing is left behind when it fails.
 */
export async function writeChecked(path: string, version: EditVersion, mode: number, bytes: Buffer, shown: string): Promise<void> {
  const temporary = join(dirname(path), `.${basename(path)}.worfy-${process.pid}-${temporaryCounter++}.tmp`)
  try {
    await writeFile(temporary, bytes, { flag: 'wx' })
    await chmod(temporary, mode)
    await checked(path, version, shown)
    await rename(temporary, path)
  } catch (error) {
    removeFile(temporary)
    throw error
  }
}

async function silentAnswer(path: string, state: EpicEdits): Promise<EpicFile> {
  const [bytes, info] = await Promise.all([readFile(path), stat(path)])
  return { path, text: bytes.toString('utf8'), version: diskVersion(bytes, info.mtimeMs), readOnly: null, pending: null, undo: silentUndo(state.kept, path, bytes) !== null }
}

/** Finds the file, then runs `write` on it, for a Ticket under its lock. */
async function writing(reading: Reading, target: Target, harnessDir: string | undefined, write: (path: string, ticket: boolean) => Promise<EpicFile>): Promise<EpicFile> {
  const { path, ticket } = await editable(reading, target)
  return ticket ? withTicketLock(path, () => write(path, ticket), harnessDir) : write(path, ticket)
}

async function editSilent(path: string, ticket: boolean, dataDir: string, target: SectionTarget): Promise<EpicFile> {
  const { bytes, mode } = await checked(path, target.version, target.path)
  const decoded = decodeText(bytes)
  if (decoded === null) throw notUtf8(target.path)
  const out = Buffer.concat([decoded.bom, Buffer.from(edited(decoded.text, target.heading, target.text, ticket, target.path), 'utf8')])
  const state = readEpicEdits(dataDir)
  // The version before the write is kept first; dropped again when the write does not happen.
  const keep: KeptVersion = { mode: 'silent', path, bytes: bytes.toString('base64'), wrote: sha256(out), at: new Date().toISOString() }
  const after: EpicEdits = { edits: state.edits, kept: [...state.kept, keep] }
  writeEpicEdits(dataDir, after)
  try {
    await writeChecked(path, target.version, mode, out, target.path)
  } catch (error) {
    writeEpicEdits(dataDir, state)
    throw error
  }
  return silentAnswer(path, after)
}

async function undoSilent(path: string, dataDir: string, target: Target): Promise<EpicFile> {
  const state = readEpicEdits(dataDir)
  const at = state.kept.findLastIndex((each) => each.mode === 'silent' && each.path === path)
  if (at === -1) throw new Error(`${target.path}: nothing to undo`)
  const { bytes, mode } = await checked(path, target.version, target.path)
  // Only worfy's own write is undone: a file bin/ticket or an agent wrote since keeps their change (its Status too).
  if (silentUndo(state.kept, path, bytes) === null) throw changedOnDisk(target.path)
  const previous = Buffer.from((state.kept[at] as Extract<KeptVersion, { mode: 'silent' }>).bytes, 'base64')
  await writeChecked(path, target.version, mode, previous, target.path)
  const after: EpicEdits = { edits: state.edits, kept: state.kept.filter((_, index) => index !== at) }
  writeEpicEdits(dataDir, after)
  return silentAnswer(path, after)
}

// ── the channels ─────────────────────────────────────────────────────────────

/** Reads the newest main in Full mode (an edit goes over the main of now), the Workflow folder in Silent mode. */
async function newest(root: string, deps: EpicDeps): Promise<Reading> {
  const reading = await readingOf(root, deps)
  if (reading.layout.mode === 'full' && reading.ref === null) throw new Error('the main branch of the Project does not resolve: an unsaved edit is kept with the commit of main it is made on')
  return reading
}

const hasRef = (reading: Reading): reading is Reading & { ref: MainRef } => reading.ref !== null

/** The edit channels over the given deps and save signal; the app's below. */
export function epicEditHandlers(deps: EpicDeps, signal: () => Pick<SaveSignal, 'saveOverview'> = appSaveSignal): HandlerModule {
  const project = (projectId: string): { root: string; dataDir: string } => ({ root: projectStore().get(projectId).path, dataDir: projectStore().dataDir(projectId) })
  return [
    defineHandler(epicEdit, ({ projectId, ...target }) =>
      serially(projectId, async () => {
        const { root, dataDir } = project(projectId)
        const reading = await newest(root, deps)
        return hasRef(reading) ? editFull(reading, dataDir, target, deps.git) : writing(reading, target, deps.harnessDir, (path, ticket) => editSilent(path, ticket, dataDir, target))
      }),
    ),
    defineHandler(epicUndo, ({ projectId, ...target }) =>
      serially(projectId, async () => {
        const { root, dataDir } = project(projectId)
        const reading = await newest(root, deps)
        return hasRef(reading) ? undoFull(reading, dataDir, target, deps.git) : writing(reading, target, deps.harnessDir, (path) => undoSilent(path, dataDir, target))
      }),
    ),
    defineHandler(epicDiscard, ({ projectId, ...target }) =>
      serially(projectId, async () => {
        const { root, dataDir } = project(projectId)
        const reading = await newest(root, deps)
        if (!hasRef(reading)) throw new Error('Silent mode keeps no unsaved edit: «Done» wrote the file')
        return discardFull(reading, dataDir, target, deps.git)
      }),
    ),
    defineHandler(epicSave, async ({ projectId, again }): Promise<EpicSaveAnswer> => {
      // The data folder is read and pruned in the Project's queue; the send, which may start the Orchestrator, after it.
      const collected = await serially(projectId, async () => {
        const { root, dataDir } = project(projectId)
        const reading = await newest(root, deps)
        return hasRef(reading) ? toSave(reading, dataDir, deps.git) : null
      })
      if (collected === null) return { kind: 'silent', files: [], conflicts: [], dropped: [] }
      const { save, dropped, notUtf8 } = collected
      return { ...(await signal().saveOverview(projectId, save, { again: again === true })), dropped, ...(notUtf8.length === 0 ? {} : { notUtf8 }) }
    }),
  ]
}

/** The app's: the layouts' cache and the workflow hub's model, as the read channel's. */
const appDeps: EpicDeps = {
  layout: (root) => projectLayouts().get(root),
  model: async (root) => (await import('./workflow')).workflowHub.model(root),
}

export default epicEditHandlers(appDeps) satisfies HandlerModule
