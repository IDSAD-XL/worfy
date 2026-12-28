// Handlers of the `profileEdit` domain (src/shared/ipc/profile-edit.ts, worfy-polish ticket 78): "Edit
// profile" of Project settings. The Profile is read, checked and written only through the Harness's
// `bin/profile-set --field <name>…` (ADR-0073), with the fields of PROFILE_EDIT_FIELDS and nothing else:
// worfy never writes `profile.json` itself (ADR-0002, ADR-0005). `read` reads them with their fingerprint,
// and `mode` and `workflow.folder` beside them; `check` is `--check` of the form's values (the draft
// schema's rules, nothing written); `write` is `--set` with `--expect` of the fingerprint read, so a
// Profile changed since then is not written.
//
// `move` (worfy-polish ticket 81) moves the Project's workflow files between Full and Silent mode through
// `bin/profile-set --move` (the Harness checks the trees and the open PRs, moves and commits the files on both
// sides and writes `mode` and `workflow.folder`, rolling everything back on a failure). worfy adds the refusals only
// it can tell: a Session of the Project at work, or with a live background task, which may still write files, in a git
// worktree of the Project outside its root too; an open Product Session, idle or not, since it goes on writing to the
// Product Session folder it was started with (worfy-polish ticket 505); and, on
// the way to Silent mode, edits of the Epic overview kept in the data folder that main does not have, which nothing
// shows in Silent mode (ticket 416). After a move to Full mode it says when the main branch the window reads (ADR-0107)
// does not have the move's commit yet: the Tickets are out of sight until it does. Its watches of the Project (Tickets, documents)
// close for the move and open again after it, as for a removal: Windows refuses to delete a folder a watch
// holds a handle inside. They open again where the files are now: the cached layout of the root is dropped,
// the Tickets watch reads the layout afresh, and the documents watch starts at the root `docsSource` names.
//
// A window of a Linked machine with full access calls these handlers through the link, as `ecoMode`
// does: the root it sends must be a Project of this Machine, and the Profile is written here.
//
// Allow in Project (worfy-mcp-live ticket 05, allowMcpServer) writes one name onto `mcp.allowed` through the
// same script, for agent.mcpAction (src/main/ipc/agent.ts): a Session's row of a server its list keeps out.
// Allow all (ticket 09, allowMcpServers) writes several names with one `--set`, for agent.mcpAllowAll.
// readProfileField, checkProfileField and writeProfileField are the same chain for one field, for the canvas tool
// profile_propose (worfy-profile-proposal ticket 02): the owner's Accept in a card writes the field an agent proposed.
import { resolve } from 'node:path'
import type { SessionState } from '../../shared/agent/events'
import { pipelineFingerprintSchema } from '../../shared/ipc/pipeline'
import {
  PROFILE_EDIT_FIELDS,
  PROFILE_FIXED_FIELDS,
  profileEditCheck,
  profileEditIssueSchema,
  profileEditMove,
  profileEditRead,
  profileEditWrite,
  type ProfileEditIssue,
  type ProfileEditRead,
  type ProfileEditValues,
  type ProfileEditWriteResult,
  type ProfileMoveResult,
} from '../../shared/ipc/profile-edit'
import { isInsidePath } from '../claude-home/registry'
import type { SessionRegistry } from '../agent/session/registry'
import type { DocsHub, DocsRoot } from '../docs/watch'
import { harnessScriptEnv } from '../harness/script-env'
import { realInsideProjects } from '../link/caller'
import { moveStarted } from '../projects/moves-in-flight'
import { projectOfFolder } from '../projects/project-of-folder'
import { realpathOrSelf } from '../projects/real-path'
import { projectStore } from '../projects/store'
import { claudeHome } from '../storage/paths'
import { projectLayouts, type LayoutCache } from '../workflow/folder'
import { resolveSource, runGit } from '../workflow/main-ref'
import { DEFAULT_MCP_SERVERS, HarnessScriptStartError, MCP_ALLOWED_FIELD, scriptFailureDetail, type ProfileRun } from '../workflow/profile'
import type { WorkflowHub } from '../workflow/watch'
import type { EditsNotInMain } from './epic-edit'
import { defineHandler, type HandlerModule } from './index'
import { PROFILE_SET_BUSY, PROFILE_SET_CONFLICT, profileSetRunner, type ProfileSetRunner } from './pipeline'

const fieldArgs = (fields: readonly string[]): string[] => fields.flatMap((field) => ['--field', field])
const EDIT_ARGS = fieldArgs(PROFILE_EDIT_FIELDS)

/** The reason "Edit profile" is not offered on a Harness whose `bin/profile-set` writes only some fields, or none. */
export const PROFILE_SET_TOO_OLD = "this Harness's bin/profile-set does not write these Profile fields; update the Harness"

/**
 * A run of `bin/profile-set`, or null when this Harness has none, or one older than `--field <any field>`:
 * that one refuses the name as a usage error (exit 2, "--field takes workflow.agents or agents", or
 * "unknown argument: --field" before it had --field), and knows no `--check`.
 */
async function runOrTooOld(run: ProfileSetRunner, args: readonly string[], stdin?: string): Promise<ProfileRun | null> {
  try {
    const done = await run(args, stdin)
    return done.code === 2 && /--field takes workflow\.agents or agents|unknown argument: --(?:field|check)/u.test(done.stderr) ? null : done
  } catch (error) {
    if (error instanceof HarnessScriptStartError && error.code === 'ENOENT') return null
    throw error
  }
}

/** Why Allow wrote nothing: other writes changed the list between each of its reads and its write. */
export const ALLOW_CONFLICT = 'The profile changed while Allow wrote it; nothing was written. Press Allow again.'
/** Why Allow wrote nothing: another write held the Profile for the whole wait. */
export const ALLOW_BUSY = 'Another change of this profile is being written. Press Allow again in a moment.'
/**
 * How many times Allow reads the list and writes it when a write from outside worfy's Allow (Edit profile,
 * an agent, the person's editor) changed it in between: Allow only adds one name, so it may read the new
 * list and add the name to that.
 */
export const ALLOW_TRIES = 3

/** The Allow writes of each Project now: the last one, which the next waits for (allowMcpServer). */
const allowWrites = new Map<string, Promise<unknown>>()

/**
 * Allow in Project (worfy-mcp-live ticket 05): puts the MCP server `name` on the list `mcp.allowed` of the
 * Profile of the Project at `root` — the field Edit profile writes, through the same `bin/profile-set`:
 * `--read` of the field, then one `--set` with `--expect` of its fingerprint, so a list changed in between is
 * not written over; then the list is read again and the name added to it, ALLOW_TRIES times in all. The
 * Allows of one Project (`project`: its folder, `root` by default) take turns, each reading the list after the
 * write before it: Allow pressed on many servers at once writes them all. A Profile with no list has the
 * default one (DEFAULT_MCP_SERVERS, ADR-0021): the name is added to that. A name already on the list writes
 * nothing. Rejects with the reason, as Edit profile would say it, when nothing was written: a Harness too
 * old, a conflict on every try, a busy Profile, a refused value.
 */
export function allowMcpServer(run: ProfileSetRunner, root: string, name: string, project: string = root): Promise<void> {
  return allowMcpServers(run, root, [name], project)
}

/**
 * Allow all (worfy-mcp-live ticket 09): allowMcpServer for every name of `names` with one `--set` — the list read,
 * the names it lacks added in their order — in the same queue of the Project. Names on the list already write
 * nothing; all of them there: no write at all.
 */
export function allowMcpServers(run: ProfileSetRunner, root: string, names: readonly string[], project: string = root): Promise<void> {
  const key = realpathOrSelf(resolve(project)).normalize('NFC')
  const before = allowWrites.get(key) ?? Promise.resolve()
  const mine = before.then(
    () => writeAllowed(run, root, names),
    () => writeAllowed(run, root, names),
  )
  allowWrites.set(key, mine)
  const forget = (): void => {
    if (allowWrites.get(key) === mine) allowWrites.delete(key)
  }
  mine.then(forget, forget)
  return mine
}

/** One Allow's write: allowMcpServers, once the Allow before it in the Project has ended. */
async function writeAllowed(run: ProfileSetRunner, root: string, names: readonly string[]): Promise<void> {
  const args = ['-C', root, '--field', MCP_ALLOWED_FIELD]
  for (let attempt = 1; ; attempt += 1) {
    const read = await runOrTooOld(run, [...args, '--read'])
    if (read === null) throw new Error(PROFILE_SET_TOO_OLD)
    if (read.code !== 0) throw failure(read, '--read')
    const { fields, fingerprint } = readFields(read)
    const now = fields[MCP_ALLOWED_FIELD]
    const listed = now === null || now === undefined ? [...DEFAULT_MCP_SERVERS] : stringsOf(now)
    const added = [...new Set(names)].filter((name) => !listed.includes(name))
    if (added.length === 0) return
    const set = await run([...args, '--expect', fingerprint, '--set', '-'], JSON.stringify({ [MCP_ALLOWED_FIELD]: [...listed, ...added] }))
    if (set.code === 0) return
    if (set.code === PROFILE_SET_CONFLICT) {
      if (attempt < ALLOW_TRIES) continue
      throw new Error(ALLOW_CONFLICT)
    }
    if (set.code === PROFILE_SET_BUSY) throw new Error(ALLOW_BUSY)
    if (set.code === 1) throw new Error(reasonOf(set))
    throw failure(set, '--set')
  }
}

/** One field of the Profile as `--field <name> --read` prints it: its value (null when absent) and the fingerprint. */
export interface ProfileFieldRead {
  value: unknown
  fingerprint: string
}

/** What a write of one field did (writeProfileField): written, or nothing written and why. */
export type ProfileFieldWrite = { status: 'written'; warning: string | null } | { status: 'conflict' } | { status: 'busy' } | { status: 'invalid'; reason: string }

/**
 * The field `field` of the Profile of the Project at `root` (profile_propose, worfy-profile-proposal ticket 02): the
 * first step of the chain Allow in Project takes, `--read` of the field. Rejects with the reason when there is none:
 * a Harness too old, a failed run.
 */
export async function readProfileField(run: ProfileSetRunner, root: string, field: string): Promise<ProfileFieldRead> {
  const read = await runOrTooOld(run, ['-C', root, '--field', field, '--read'])
  if (read === null) throw new Error(PROFILE_SET_TOO_OLD)
  if (read.code !== 0) throw failure(read, '--read')
  const { fields, fingerprint } = readFields(read)
  return { value: fields[field] ?? null, fingerprint }
}

/** Why `value` cannot be written to `field` by the draft schema's rules (`--check -`, nothing written); null when it can. */
export async function checkProfileField(run: ProfileSetRunner, root: string, field: string, value: unknown): Promise<string | null> {
  const checked = await runOrTooOld(run, ['-C', root, '--field', field, '--check', '-'], JSON.stringify({ [field]: value }))
  if (checked === null) return PROFILE_SET_TOO_OLD
  if (checked.code === 0) return null
  if (checked.code === 1) return problemsOf(checked)
  throw failure(checked, '--check')
}

/**
 * Writes `value` to `field` with `--set` and `--expect <expected>`, the fingerprint readProfileField gave: a field
 * changed since then is a conflict, and nothing is written. One try: the caller showed the owner the value it read.
 */
export async function writeProfileField(run: ProfileSetRunner, root: string, field: string, value: unknown, expected: string): Promise<ProfileFieldWrite> {
  const set = await runOrTooOld(run, ['-C', root, '--field', field, '--expect', expected, '--set', '-'], JSON.stringify({ [field]: value }))
  if (set === null) return { status: 'invalid', reason: PROFILE_SET_TOO_OLD }
  if (set.code === PROFILE_SET_CONFLICT) return { status: 'conflict' }
  if (set.code === PROFILE_SET_BUSY) return { status: 'busy' }
  if (set.code === 1) return { status: 'invalid', reason: problemsOf(set) }
  if (set.code !== 0) throw failure(set, '--set')
  const warning = jsonOf(set.stdout)?.warning
  return { status: 'written', warning: typeof warning === 'string' ? warning : null }
}

/** The reason "Move" is refused on a Harness whose `bin/profile-set` has no `--move`. */
export const PROFILE_MOVE_TOO_OLD = "this Harness's bin/profile-set cannot move the workflow files; update the Harness"

/**
 * How long a move may take before worfy stops it: it lists the open PRs and copies and commits every workflow
 * file, thousands in a large project. A stopped move is rolled back by the next one (its marker beside the
 * Profile), so the limit only keeps a hung run from holding the watches closed for good.
 */
export const MOVE_TIMEOUT_MS = 30 * 60_000

/** The states of a Session at work: a move waits until it is idle, or closed. */
const AT_WORK: readonly SessionState[] = ['starting', 'busy', 'needs_permission']

/** What a move asks of a live Session: where it works, and whether it may still write files there. */
interface MoveSession {
  readonly cwd: string
  readonly state: SessionState
  /** The number of its live background tasks (Session.backgroundTasks()); absent: none. */
  readonly backgroundTasks?: number
  /** It is a Product Session; absent: no. */
  readonly product?: boolean
}

/** Whether `path` is `root` or inside it, by either spelling of each (a link on the way spells it twice). */
function within(path: string, root: string): boolean {
  const spellings = (one: string): string[] => [...new Set([one, realpathOrSelf(one)])]
  return spellings(path).some((one) => spellings(root).some((other) => isInsidePath(one.normalize('NFC'), other.normalize('NFC'))))
}

/** Why a run failed, in a line: its exit code and what its stderr says. */
function failure(run: ProfileRun, what: string): Error {
  const how = run.code === null ? `stopped${run.signal ? ` by ${run.signal}` : ''}` : `exit ${run.code}`
  const detail = scriptFailureDetail(run.stderr)
  return new Error(`bin/profile-set ${what} failed (${how})${detail ? `: ${detail}` : ''}`)
}

/** The JSON object a run printed on stdout, or null. */
function jsonOf(stdout: string): Record<string, unknown> | null {
  try {
    const json: unknown = JSON.parse(stdout)
    return typeof json === 'object' && json !== null && !Array.isArray(json) ? (json as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** The fields of a `--read` answer, or a reason it is not one. */
function readFields(run: ProfileRun): { name: string; fields: ProfileEditValues; fingerprint: string } {
  const json = jsonOf(run.stdout)
  const fingerprint = pipelineFingerprintSchema.safeParse(json?.fingerprint)
  const fields = json?.fields
  if (json !== null && typeof json.name === 'string' && typeof fields === 'object' && fields !== null && !Array.isArray(fields) && fingerprint.success) {
    return { name: json.name, fields: fields as ProfileEditValues, fingerprint: fingerprint.data }
  }
  throw new Error(`bin/profile-set --read printed an unexpected answer: ${JSON.stringify(run.stdout.slice(0, 200))}`)
}

/** The message of a refusal, without the script's name. */
const reasonOf = (run: ProfileRun): string => scriptFailureDetail(run.stderr).replace(/^profile-set: /u, '') || 'bin/profile-set refused the change'

/** The problems of an exit 1: those its stdout names, else its stderr as one problem of the whole form. */
function issuesOf(run: ProfileRun): ProfileEditIssue[] {
  const errors = jsonOf(run.stdout)?.errors
  const parsed = profileEditIssueSchema.array().safeParse(errors)
  if (parsed.success && parsed.data.length > 0) return parsed.data
  return [{ path: '', message: reasonOf(run) }]
}

/** The problems of an exit 1 in a line, each after the field it is of. */
const problemsOf = (run: ProfileRun): string =>
  issuesOf(run)
    .map((issue) => (issue.path === '' ? issue.message : `${issue.path} ${issue.message}`))
    .join('; ')

/** The value `--set` and `--check` take: exactly the fields of PROFILE_EDIT_FIELDS, a field the window left out is null. */
const valueOf = (values: ProfileEditValues): string => JSON.stringify(Object.fromEntries(PROFILE_EDIT_FIELDS.map((field) => [field, Object.hasOwn(values, field) ? values[field] : null])))

export interface ProfileEditHandlersOptions {
  projects?: () => readonly { readonly path: string }[]
  /** `bin/profile-set`; the app's (profileSetRunner) when absent. */
  profileSet?: ProfileSetRunner
  /** `bin/profile-set` for a move, with its longer time limit; the app's when absent. */
  profileMove?: ProfileSetRunner
  /** The live Sessions of the app (the Session registry's list); the app's when absent. */
  sessions?: () => Promise<readonly MoveSession[]>
  /** The edits of the Epic overview the Project at `root` keeps that its main branch does not carry; the app's when absent. */
  unsavedEdits?: (root: string) => Promise<EditsNotInMain>
  /** Closes worfy's watches of the Project at `root` for a move; the returned function watches it again. The app's when absent. */
  holdWatches?: (root: string) => Promise<() => Promise<void>>
  /** The layouts of the Projects: how many repositories one has, and the entry a move makes stale. The app's cache when absent. */
  layouts?: Pick<LayoutCache, 'get' | 'forget'>
}

/** The app's live Sessions: the registry is imported on a move, not with this module. */
async function appSessions(): Promise<readonly MoveSession[]> {
  const { sharedRegistry } = await import('../agent/app-registry')
  return moveSessionsOf(sharedRegistry())
}

/** The live Sessions of `registry` as a move asks for them. */
export function moveSessionsOf(registry: Pick<SessionRegistry, 'list' | 'get'>): MoveSession[] {
  return registry.list().map(({ sessionId, cwd, state }) => {
    const session = registry.get(sessionId)
    return { cwd, state, backgroundTasks: session.backgroundTasks().length, product: session.kind === 'product' }
  })
}

/**
 * The ids of the Projects of the app at `root`: their data folders and documents watches go by id. By real paths: a move
 * has the real one, and the list may keep a path through a link.
 */
const projectIdsAt = (root: string): string[] =>
  projectStore()
    .list()
    .filter((project) => realpathOrSelf(resolve(project.path)) === realpathOrSelf(resolve(root)))
    .map((project) => project.id)

/** The edits of the Epic overview kept for the Project at `root` that main does not carry (src/main/ipc/epic-edit.ts). */
async function appUnsavedEdits(root: string, layouts: Pick<LayoutCache, 'get'>): Promise<EditsNotInMain> {
  const { editsNotInMain } = await import('./epic-edit')
  const found = await Promise.all(projectIdsAt(root).map((id) => editsNotInMain(root, (at) => layouts.get(at), projectStore().dataDir(id))))
  // The ids are of one repository, so what shows the edits is the same for each that has some.
  const first = found.find((each) => each.files.length > 0)
  return { files: found.flatMap((each) => each.files), showWith: first?.showWith ?? null, offBranch: first?.offBranch ?? false }
}

/** Why unsaved edits refuse the move, with what the Epic overview offers for them and how to see them there. */
function unsavedReason({ files, showWith, offBranch }: EditsNotInMain): string {
  const it = files.length === 1 ? 'it' : 'them'
  const what = files.length === 1 ? '1 unsaved edit of an Epic is' : `${files.length} unsaved edits of Epics are`
  const names = files.slice(0, 5).map((file) => file.path).join(', ') + (files.length > 5 ? ` and ${files.length - 5} more` : '')
  const gone = files.filter((file) => file.gone).length
  const lossy = files.filter((file) => file.notUtf8 === true).length
  const save = `Save ${it} there and wait for the merge, or Undo ${it}`
  const where = [...(gone > 0 ? ['main no longer has the file'] : []), ...(lossy > 0 ? [`${gone > 0 ? 'it' : 'the file'} is not UTF-8 text`] : [])].join(' or ')
  const act = gone + lossy === files.length ? 'Press Discard edit there' : where !== '' ? `${save} (Discard edit where ${where})` : save
  const see = showWith === null ? 'The Epic overview shows' : `Run ${showWith} in the repository: the Epic overview then shows`
  const back = offBranch ? 'check your branch out again and ' : ''
  return `${what} not in the main branch, and Silent mode does not show ${it}: ${names}. ${see} ${it}. ${act}, then ${back}move the files`
}

/**
 * After a move, to Full mode: the branch of the repository at `root` that got the move's commit and the main branch the
 * window shows the Tickets from, when that one does not have the commit; null when it does, or when files on disk are
 * shown: the folder, or the Workflow folder of Silent mode.
 */
async function moveNotInMain(root: string, layouts: Pick<LayoutCache, 'get'>): Promise<{ branch: string; main: string } | null> {
  const source = await resolveSource(root, await layouts.get(root), { details: false })
  if (source.kind === 'tree') return null
  const has = await runGit(root, ['merge-base', '--is-ancestor', 'HEAD', source.sha]).then(() => true, () => false)
  if (has) return null
  const branch = (await runGit(root, ['symbolic-ref', '--short', 'HEAD'])).trim()
  return { branch, main: source.ref.replace(/^refs\/(?:heads|remotes)\//u, '') }
}

export interface ProjectWatches {
  workflowHub: Pick<WorkflowHub, 'hold'>
  docsHub: Pick<DocsHub, 'hold'>
  /** Where the documents of the Project at a root are now (src/main/ipc/docs.ts, docsSource). */
  docsSource: (root: string) => Promise<DocsRoot>
}

/**
 * Closes the Tickets watch of `root` (keyed by the folder) and the documents watch of each Project id in `ids`.
 * The returned function opens them again: the Tickets watch reads the layout afresh, the documents watch
 * starts at the root `docsSource` names then, so after a move it follows the files to their new place. A
 * `docsSource` that fails leaves the documents where they were watched.
 */
export async function holdProjectWatches(watches: ProjectWatches, root: string, ids: readonly string[]): Promise<() => Promise<void>> {
  const [tickets, ...documents] = await Promise.all([watches.workflowHub.hold(root), ...ids.map((id) => watches.docsHub.hold(id))])
  return async () => {
    const at = documents.length === 0 ? undefined : await watches.docsSource(root).catch(() => undefined)
    await Promise.all([tickets(), ...documents.map((watchAgain) => watchAgain(at))])
  }
}

/** The app's watches of the Project at `root`: its Tickets watch and the documents watch of each of its ids. */
async function appHoldWatches(root: string): Promise<() => Promise<void>> {
  const [{ workflowHub }, { docsHub, docsSource }] = await Promise.all([import('./workflow'), import('./docs')])
  return holdProjectWatches({ workflowHub, docsHub, docsSource: (at) => docsSource(at) }, root, projectIdsAt(root))
}

/** The strings of a JSON array, none when it is not one. */
const stringsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : [])

type AttributionLines = NonNullable<Extract<ProfileMoveResult, { status: 'moved' }>['attributionLines']>

/**
 * After a move to Silent mode: what an `attribution: "on"` written in the Profile of `root` leaves in commits and pull
 * requests, turned off when the person chose it (`turnOff`). It never throws: the files have moved. `warning`: why that
 * write is not in the Harness history.
 */
async function attributionAfterMove(profileSet: ProfileSetRunner, root: string, turnOff: boolean): Promise<{ lines?: AttributionLines; warning: string | null }> {
  const field = ['-C', root, ...fieldArgs(['attribution'])]
  const kept = (problem: string | null): { lines: AttributionLines; warning: null } => ({ lines: { on: true, problem }, warning: null })
  try {
    const run = await profileSet([...field, '--read'])
    if (run.code !== 0) throw failure(run, '--read')
    const { fields, fingerprint } = readFields(run)
    if (fields.attribution !== 'on') return { warning: null }
    if (!turnOff) return kept(null)
    const set = await profileSet([...field, '--expect', fingerprint, '--set', '-'], JSON.stringify({ attribution: 'off' }))
    if (set.code !== 0) return kept(reasonOf(set))
    const warning = jsonOf(set.stdout)?.warning
    return { lines: { on: false, problem: null }, warning: typeof warning === 'string' ? warning : null }
  } catch (error) {
    if (turnOff) return kept(error instanceof Error ? error.message : String(error))
    console.warn('[profile] the attribution of a Project that moved to Silent mode could not be read', error)
    return { warning: null }
  }
}

/** The reasons of a refused move (exit 1): the problems its stdout names, else its stderr. */
const moveReasonOf = (run: ProfileRun): string =>
  issuesOf(run)
    .map((issue) => issue.message)
    .join('; ')

export function profileEditHandlers(options: ProfileEditHandlersOptions = {}): HandlerModule {
  const projects = options.projects ?? (() => projectStore().list())
  const profileSet = options.profileSet ?? profileSetRunner(claudeHome(), harnessScriptEnv)
  const profileMove = options.profileMove ?? options.profileSet ?? profileSetRunner(claudeHome(), harnessScriptEnv, MOVE_TIMEOUT_MS)
  const sessions = options.sessions ?? appSessions
  const holdWatches = options.holdWatches ?? appHoldWatches
  const layouts = options.layouts ?? projectLayouts()
  const unsavedEdits = options.unsavedEdits ?? ((root: string) => appUnsavedEdits(root, layouts))
  /** The root as a Project of this Machine, or null: a window that shows a Linked machine sends that Machine's roots here. */
  const projectOf = (root: string): string | null => realInsideProjects(resolve(root), projects())
  const checkedRoot = (root: string, channel: string): string => {
    const checked = projectOf(root)
    if (checked === null) throw new Error(`${channel}: ${root} is not a Project of this Machine; a Profile is written on the Machine of its Project`)
    return checked
  }
  return [
    defineHandler(profileEditRead, async ({ root }): Promise<ProfileEditRead> => {
      const checked = projectOf(root)
      if (checked === null) return { available: false, reason: 'not a Project of this Machine' }
      const [edit, fixed] = await Promise.all([
        runOrTooOld(profileSet, ['-C', checked, ...EDIT_ARGS, '--read']),
        runOrTooOld(profileSet, ['-C', checked, ...fieldArgs(PROFILE_FIXED_FIELDS), '--read']),
      ])
      if (edit === null || fixed === null) return { available: false, reason: PROFILE_SET_TOO_OLD }
      if (edit.code !== 0) throw failure(edit, '--read')
      if (fixed.code !== 0) throw failure(fixed, '--read')
      const read = readFields(edit)
      const fixedRead = readFields(fixed)
      const repos = await layouts.get(checked).then((layout) => layout.repos.length, () => 0)
      return {
        available: true,
        name: read.name,
        values: read.fields,
        fixed: fixedRead.fields,
        fixedFingerprint: fixedRead.fingerprint,
        interrupted: jsonOf(fixed.stdout)?.interrupted === true,
        severalRepos: repos > 1,
        fingerprint: read.fingerprint,
      }
    }),
    defineHandler(profileEditCheck, async ({ root, values }): Promise<ProfileEditIssue[]> => {
      const checked = checkedRoot(root, 'profileEdit.check')
      const run = await runOrTooOld(profileSet, ['-C', checked, ...EDIT_ARGS, '--check', '-'], valueOf(values))
      if (run === null) return [{ path: '', message: PROFILE_SET_TOO_OLD }]
      if (run.code === 0) return []
      if (run.code === 1) return issuesOf(run)
      throw failure(run, '--check')
    }),
    defineHandler(profileEditWrite, async ({ root, values, expected }): Promise<ProfileEditWriteResult> => {
      const checked = checkedRoot(root, 'profileEdit.write')
      const run = await runOrTooOld(profileSet, ['-C', checked, ...EDIT_ARGS, '--expect', expected, '--set', '-'], valueOf(values))
      if (run === null) return { status: 'invalid', reason: PROFILE_SET_TOO_OLD, issues: [] }
      if (run.code === PROFILE_SET_CONFLICT) return { status: 'conflict' }
      if (run.code === PROFILE_SET_BUSY) return { status: 'busy' }
      if (run.code === 1) return { status: 'invalid', reason: reasonOf(run), issues: issuesOf(run) }
      if (run.code !== 0) throw failure(run, '--set')
      const json = jsonOf(run.stdout)
      const fingerprint = pipelineFingerprintSchema.safeParse(json?.fingerprint)
      if (!fingerprint.success) throw new Error(`bin/profile-set --set printed an unexpected answer: ${JSON.stringify(run.stdout.slice(0, 200))}`)
      return { status: 'saved', fingerprint: fingerprint.data, warning: typeof json?.warning === 'string' ? json.warning : null }
    }),
    defineHandler(profileEditMove, async ({ root, to, folder, expected, attribution }): Promise<ProfileMoveResult> => {
      const checked = checkedRoot(root, 'profileEdit.move')
      // The Workflow folder the files live in now (Silent mode): a Session working there is at work on them too.
      const fixedRun = await runOrTooOld(profileSet, ['-C', checked, ...fieldArgs(PROFILE_FIXED_FIELDS), '--read'])
      if (fixedRun === null) return { status: 'refused', reason: PROFILE_MOVE_TOO_OLD }
      if (fixedRun.code !== 0) throw failure(fixedRun, '--read')
      const current = readFields(fixedRun).fields['workflow.folder']
      const folders = [checked, ...(typeof current === 'string' ? [current] : []), ...(folder === null ? [] : [folder])]
      // A Session in a git worktree of the Project that lies outside its root is the Project's too.
      const listed = projects()
      const ofProject = (cwd: string): boolean => {
        const project = projectOfFolder(listed, cwd)
        return project !== undefined && realpathOrSelf(resolve(project.path)) === realpathOrSelf(checked)
      }
      const ofThis = (session: MoveSession): boolean => {
        const inFolders = folders.some((one) => within(session.cwd, one))
        // A Product Session writes for the Project it is of: one of a Project inside this one is not this one's.
        if (session.product === true) return projectOfFolder(listed, session.cwd) === undefined ? inFolders : ofProject(session.cwd)
        return inFolders || ofProject(session.cwd)
      }
      /** Why a Session of the Project stops the move, or null. */
      const stopped = async (): Promise<string | null> => {
        const here = (await sessions()).filter(ofThis)
        // Its folder was given to it at its start: it would go on writing where the files no longer are.
        if (here.some((session) => session.product === true)) return 'a Product Session of the Project is open, and it writes only to the folder it was started with: close it, then move the files'
        const working = here.filter((session) => AT_WORK.includes(session.state))
        if (working.length > 0) return `a Session of the Project is at work (${working.length === 1 ? 'one Session' : `${working.length} Sessions`}): let it finish or close it, then move the files`
        // Its turn ended, and what it left running (a background Subagent, a command) may still write files.
        const background = here.filter((session) => (session.backgroundTasks ?? 0) > 0)
        if (background.length > 0)
          return `${background.length === 1 ? 'a Session of the Project has' : `${background.length} Sessions of the Project have`} a background task running: let it finish or stop it, then move the files`
        return null
      }
      const before = await stopped()
      if (before !== null) return { status: 'refused', reason: before }
      if (to === 'silent') {
        const unsaved = await unsavedEdits(checked)
        if (unsaved.files.length > 0) return { status: 'refused', reason: unsavedReason(unsaved) }
      }
      // Until the files stand on one side: "Restart when idle" waits for it.
      const moveEnded = moveStarted()
      let run: ProfileRun
      let after: Awaited<ReturnType<typeof attributionAfterMove>> = { warning: null }
      try {
        const watchAgain = await holdWatches(checked)
        try {
          // The checks above took their time, and a Session may have been opened or set to work since.
          const now = await stopped()
          if (now !== null) return { status: 'refused', reason: now }
          run = await profileMove(['-C', checked, '--expect', expected, '--move', to, ...(folder === null ? [] : ['--folder', folder])])
          if (run.code === 0 && to === 'silent') after = await attributionAfterMove(profileSet, checked, attribution === 'off')
        } finally {
          // Whatever the answer: a move stopped half-way or rolled back leaves the layout to be read again too.
          layouts.forget(checked)
          await watchAgain()
        }
      } finally {
        moveEnded()
      }
      if (run.code === 2 && /unknown argument: --move/u.test(run.stderr)) return { status: 'refused', reason: PROFILE_MOVE_TOO_OLD }
      if (run.code === PROFILE_SET_CONFLICT) return { status: 'conflict' }
      if (run.code === PROFILE_SET_BUSY) return { status: 'busy' }
      if (run.code === 1) {
        const left = stringsOf(jsonOf(run.stdout)?.leftover)
        return left.length > 0 ? { status: 'failed', reason: moveReasonOf(run), left } : { status: 'refused', reason: moveReasonOf(run) }
      }
      if (run.code !== 0) throw failure(run, '--move')
      const json = jsonOf(run.stdout)
      const moved = json?.moved
      if (typeof moved !== 'object' || moved === null || Array.isArray(moved)) throw new Error(`bin/profile-set --move printed an unexpected answer: ${JSON.stringify(run.stdout.slice(0, 200))}`)
      const report = moved as Record<string, unknown>
      // None was open when the files began to move. A check that fails now must not make an error of a move that is done.
      const opened = await sessions().then((list) => list.some((session) => session.product === true && ofThis(session)), () => false)
      return {
        status: 'moved',
        mode: to,
        folder: typeof report.folder === 'string' ? report.folder : null,
        files: typeof report.files === 'number' ? report.files : 0,
        warning: typeof json?.warning === 'string' ? json.warning : after.warning,
        ignored: stringsOf(report.ignored),
        recovered: report.recovered === 'finished' || report.recovered === 'rolled-back' ? report.recovered : null,
        qmd: stringsOf(report.qmd),
        // The files have moved: a check that fails must not make an error of it.
        notInMain: await moveNotInMain(checked, layouts).catch(() => null),
        ...(opened ? { productOpened: true } : {}),
        ...(after.lines === undefined ? {} : { attributionLines: after.lines }),
      }
    }),
  ]
}

export default profileEditHandlers()
