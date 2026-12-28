// Creating the Demo project of Getting started with one call (worfy-onboarding ticket 05; spec,
// decisions 5, 6 and 13). No draft Session: the template of demo-template.ts gives both the files
// and the Profile draft, so nothing here spends tokens.
//
// 1. The folder: <home>/worfy-demo, or worfy-demo-2, -3… when it is taken. A folder inside the
//    temporary folder of the system (%TEMP% on Windows) is refused always: the system cleans it.
// 2. A demo of ours already there (its record and its folder) is the answer; nothing is created.
//    A record whose folder is gone is dropped, and its Profile removed only while the gate registry
//    still ties it to that folder (forget). A demo whose Profile is gone, its removal cut short, gets
//    it again (reopen); a folder that no longer holds the demo is not taken for it.
//    What a creation that was cut short left (worfy closed in the middle) is removed first, when its
//    record `creatingDemo` and the Profile both name the folder (clearUnfinished). A folder that is not
//    as step 3 left it, or that a Session works in, goes only after the user confirms.
// 3. The template's files, `git init -b main`, `git add -A`, one commit "Demo project" by the author
//    git knows. Without an author the call is refused before anything is written, with the commands
//    the first-run check `git-identity` gives.
// 4. The folder and a digest of its content go into getting-started.json as `creatingDemo`, then
//    `bin/project-connect --no-qmd` with the template's draft. Exit 2 means the Harness is older than
//    `--no-qmd`: the user is asked to update it (spec, risk 2). A Profile `worfy-demo` the demo did
//    not create is refused by project-connect itself and stays as it is.
// 5. The Project is added to the list as local to this Machine (`localOnly`).
// 6. Its Orchestrator is opened as `orchestrator.open` opens it, with the cheaper settings
//    (Sonnet, effort medium) saved for its Node; no message is sent. Only then does the Project
//    become active: the app opens the active Project's Orchestrator by itself, and it would start
//    on the default settings if it went first.
// 7. The record `demo` in getting-started.json (state.ts), in place of `creatingDemo`.
// A failure from step 3 on undoes what this call did — `project-connect --remove`, the Project out
// of the list, the folder — and the reason is the answer. A demo that leaves the list closes its pages: here, and in
// steps 1 and 2, the person is asked first when one may lose something (mayLeaveList). A second call while one runs waits for it
// and gets the same answer (DemoCreator). A creation and a removal wait for each other (DemoQueue).
//
// Everything that reaches outside — the home and temporary folders, git, the Harness script, the
// Project list, the Orchestrators, the state file — comes in through DemoDeps, so the contract test
// runs it in a temporary folder.
//
// The cost switch (ticket 09, DemoCostSwitch): the settings of the demo's Orchestrator Node are
// saved first, so a Session that starts meanwhile starts with them; then a live Session of that
// Orchestrator gets the change as `agent.configure` gives it, in force from its next turn; then the
// demo record keeps the cost. A live Session that refuses the change makes the call reject after
// that, with the reason for the switch's line. Calls run one after another, so the last one wins
// everywhere, and one that rejected does not stop the next.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync, type Dirent } from 'node:fs'
import { lstat, opendir, readFile, readlink } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { DEFAULT_SETTINGS, type SessionSettings, type SettingsChange } from '../../shared/agent/settings'
import type { CreateDemoResult, DemoCost, GettingStartedSnapshot, RemoveDemoResult } from '../../shared/ipc/getting-started'
import { isInsidePath } from '../claude-home/registry'
import { GIT_IDENTITY_COMMANDS } from '../first-run/checks'
import { readGateConfig } from '../gate/state'
import type { ConnectScript, ScriptRun } from '../projects/connect'
import { openUnlessUnsaved, type LeavingPages } from '../projects/open'
import { realpathOrSelf } from '../projects/real-path'
import type { ProjectStore } from '../projects/store'
import { removeTree } from '../storage/remove'
import { demoTemplate } from './demo-template'
import type { CreatingDemo, DemoContent, DemoRecord, GettingStartedState } from './state'

/** The name of the demo's Profile and of its folder (spec, decision 14). */
export const DEMO_PROFILE = 'worfy-demo'

/** "Cheaper" of decision 5: the settings the demo's Orchestrator starts with. */
export const CHEAPER_SETTINGS: SessionSettings = { model: 'sonnet', effort: 'medium', permissionMode: 'bypassPermissions' }

/**
 * The model and effort of each cost of the demo's Orchestrator (decision 5): "cheaper" as it
 * starts, "more expensive" Opus with the model's default effort. The permission mode stays as it is.
 */
export const COST_SETTINGS: Readonly<Record<DemoCost, Pick<SessionSettings, 'model' | 'effort'>>> = {
  cheaper: { model: CHEAPER_SETTINGS.model, effort: CHEAPER_SETTINGS.effort },
  'more-expensive': { model: 'opus', effort: null },
}

/** How many folder names are tried: worfy-demo, worfy-demo-2 … worfy-demo-<this>. */
const FOLDER_TRIES = 100

/** How long one git call of the creation may take. */
const GIT_TIMEOUT_MS = 60_000

/** The file of the demo's Ticket: with git's folder next to it, what tells the demo from another folder of that name. */
const DEMO_TICKET_FILE = '.scratch/todo/issues/01-done-command.md'

/** What a creation that was cut short left behind. */
export interface UnfinishedDemo {
  /** Its folder. */
  path: string
  /** Its Project, when it is in the list. */
  projectId: string | null
}

/** Runs git with `args` in `cwd`; rejects only when git cannot be started. */
export type DemoGit = (args: readonly string[], cwd: string) => Promise<ScriptRun>

export interface DemoDeps {
  /** The user's home folder (os.homedir()). */
  home: string
  /** The temporary folder of the system (os.tmpdir()). */
  tmpdir: string
  git: DemoGit
  /** `bin/project-connect` of the Harness on the machine. */
  connect: ConnectScript
  projects: Pick<ProjectStore, 'add' | 'remove' | 'select' | 'find' | 'list' | 'active'>
  /** The pages of the active Project that may lose something when the demo opens in its place. */
  leaving: LeavingPages
  /**
   * Whether Project `projectId` may leave the list, which closes its pages: when one of them may lose something, the
   * person is asked. False: they stay.
   */
  mayClose: MayClose
  /** Opens the Project's Orchestrator as `orchestrator.open` does; a Node with no saved picks gets `firstSettings`. */
  openOrchestrator: (projectId: string, firstSettings: SessionSettings) => Promise<unknown>
  state: Pick<GettingStartedState, 'demo' | 'setDemo' | 'creatingDemo' | 'setCreatingDemo'>
  /** removeUnfinished of remove.ts: `untouched` is true when the folder is as the creation left it. */
  removeUnfinished: (left: UnfinishedDemo, untouched: boolean) => Promise<RemoveDemoResult>
  /** The `match` of every gate registry entry of the Profile `profile`; none when it has none or the registry cannot be read. */
  registeredRepos: (profile: string) => Promise<readonly string[]>
  /** `bin/profile -C <folder> --name`; rejects only when it cannot be started. */
  profileName: (folder: string) => Promise<{ code: number | null; stdout: string }>
  /** Gets each step as it starts, one line. */
  progress?: (step: string) => void
}

/** A refusal whose message is the whole reason. */
class Refusal extends Error {}

/** Whether Project `projectId`, when it is in the list, may leave it (DemoDeps.mayClose). A question that fails locks nobody in. */
async function mayLeaveList(deps: DemoDeps, projectId: string | null): Promise<boolean> {
  if (projectId === null || deps.projects.find(projectId) === undefined) return true
  return deps.mayClose(projectId).catch((error: unknown) => {
    console.warn('[getting-started] the pages of the demo were not asked for unsaved changes', error)
    return true
  })
}

/** The answer when the person stays with the pages of a demo that has to go first. */
const PAGES_STAY = 'Its Project in the list has a page with unsaved changes and stays as it is. Nothing was removed.'

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const lastLine = (text: string): string => text.trim().split(/\r?\n/u).pop()?.trim() ?? ''

/** git started with `env` (the login shell's, without the caller's GIT_* variables). */
export function demoGit(env: Readonly<Record<string, string | undefined>>): DemoGit {
  return (args, cwd) =>
    new Promise((resolve, reject) => {
      execFile('git', [...args], { cwd, env: env as NodeJS.ProcessEnv, timeout: GIT_TIMEOUT_MS, encoding: 'utf8', windowsHide: true }, (error, stdout, stderr) => {
        if (error === null) return resolve({ code: 0, stdout, stderr })
        if (typeof error.code === 'number') return resolve({ code: error.code, stdout, stderr })
        if (error.killed) return resolve({ code: null, stdout, stderr: stderr || `git ${args[0] ?? ''} took longer than ${String(GIT_TIMEOUT_MS / 1000)} s` })
        reject(error)
      })
    })
}

/** DemoDeps.registeredRepos over the gate registry in `gateDir` (the Harness's `gate/` folder). */
export function gateRegistryRepos(gateDir: () => string): DemoDeps['registeredRepos'] {
  return async (profile) => (await readGateConfig(gateDir()))?.repos.filter((entry) => entry.profile === profile).map((entry) => entry.match) ?? []
}

const UPDATE_HARNESS =
  "Update the Harness first: this Harness's project-connect does not know --no-qmd. Open the first-run checks (Command palette: First-run checks) and update the Harness plugin there."

/** Runs bin/project-connect; exit 2 is a Harness older than `--no-qmd` and `--remove`. */
async function harness(deps: Pick<DemoDeps, 'connect'>, args: readonly string[], stdin: string): Promise<ScriptRun> {
  let run: ScriptRun
  try {
    run = await deps.connect(args, stdin)
  } catch (error) {
    throw new Refusal(`The Harness could not be run: ${messageOf(error)}. Check the Harness in the first-run checks (Command palette: First-run checks).`)
  }
  if (run.code === 2) throw new Refusal(UPDATE_HARNESS)
  return run
}

/** The messages of a refusal of bin/project-connect ({ ok: false, errors }), else the last line of its stderr. */
function connectErrors(run: ScriptRun): { path: string; kind: string; message: string }[] {
  try {
    const parsed = JSON.parse(run.stdout) as { errors?: unknown }
    if (Array.isArray(parsed.errors)) {
      return parsed.errors.map((each: { path?: unknown; kind?: unknown; message?: unknown }) => ({ path: String(each.path ?? ''), kind: String(each.kind ?? ''), message: String(each.message ?? '') }))
    }
  } catch {
    // not JSON: the stderr says it
  }
  return [{ path: '', kind: '', message: lastLine(run.stderr) || `exit code ${String(run.code)}` }]
}

/** Refuses a home folder inside the temporary folder of the system, where the demo would be cleaned away. */
function refuseTemporary(deps: DemoDeps): void {
  const home = realpathOrSelf(deps.home)
  const temp = realpathOrSelf(deps.tmpdir)
  if (isInsidePath(home, temp)) {
    throw new Refusal(`The home folder ${deps.home} is inside the temporary folder ${deps.tmpdir}, which the system cleans: worfy does not put the demo project there.`)
  }
}

/** Refuses when git knows no commit author outside a repository, as the first-run check asks it. */
async function requireAuthor(deps: DemoDeps): Promise<void> {
  const ask = async (key: string): Promise<string | null> => {
    const run = await deps.git(['config', '--get', key], deps.tmpdir)
    if (run.code === 0 && run.stdout.trim() !== '') return run.stdout.trim()
    if (run.code === 0 || run.code === 1) return null
    throw new Refusal(`git config failed: ${lastLine(run.stderr) || `exit code ${String(run.code)}`}`)
  }
  let missing: string[]
  try {
    const [name, email] = await Promise.all([ask('user.name'), ask('user.email')])
    missing = [name === null ? 'user.name' : null, email === null ? 'user.email' : null].filter((key): key is string => key !== null)
  } catch (error) {
    if (error instanceof Refusal) throw error
    throw new Refusal(`git could not be run: ${messageOf(error)}. Install git, then try again.`)
  }
  if (missing.length > 0) {
    throw new Refusal(`git does not know the commit author (${missing.join(' and ')} not set). Set your name and email once: ${GIT_IDENTITY_COMMANDS}`)
  }
}

/**
 * Creates the first of worfy-demo, worfy-demo-2, … that nothing occupies, and returns it. The
 * creation is the check: a name that something takes (a folder, a file, a link), also one that
 * appeared a moment ago, fails with EEXIST and the next name is tried, so the folder returned is
 * always one this call made and the rollback may delete it.
 */
function claimFolder(home: string): string {
  for (let n = 1; n <= FOLDER_TRIES; n++) {
    const folder = join(home, n === 1 ? DEMO_PROFILE : `${DEMO_PROFILE}-${String(n)}`)
    try {
      mkdirSync(folder)
      return folder
    } catch (error) {
      if ((error as NodeJS.ErrnoException | null)?.code !== 'EEXIST') throw error
    }
  }
  throw new Refusal(`${join(home, DEMO_PROFILE)} and ${String(FOLDER_TRIES - 1)} folders after it are taken.`)
}

/** Whether `folder` still holds the demo's repository. */
export function holdsDemo(folder: string): boolean {
  return existsSync(join(folder, '.git')) && existsSync(join(folder, ...DEMO_TICKET_FILE.split('/')))
}

/** The gate registry names the demo, and its Profile is not there: `project-connect --remove` was killed between the two. */
const ENTRY_LEFT = `The gate registry of the Harness still has the entry of the demo project, but its Profile ${DEMO_PROFILE} is gone: a removal was cut short. Take the entry with the profile ${DEMO_PROFILE} out of gate/config.json in the Harness home, then try again.`

/**
 * Whether the Harness answers that `folder` has no Profile: it is not registered, or the Profile its
 * entry names is not there (both exit 3). A script that cannot be run or a broken registry (exit 1) says nothing.
 */
export async function profileMissing(deps: Pick<DemoDeps, 'profileName'>, folder: string): Promise<boolean> {
  const run = await deps.profileName(folder).catch(() => null)
  return run?.code === 3
}

/** Step 4 without its record: the template's Profile over `folder`. A refusal of the script is thrown. */
async function connectDemo(deps: DemoDeps, folder: string): Promise<void> {
  deps.progress?.('Connecting the project to the Harness')
  const { draft } = demoTemplate({ root: folder, profileName: DEMO_PROFILE })
  // The time makes every Profile of the demo a new one. The script commits what it wrote, and a removal
  // killed before its own commit left the last Profile committed: the same text again would be "nothing
  // to commit", a refusal at every try.
  const rules = `${draft.rules.trimEnd()}\n- Connected at ${new Date().toISOString()}.\n`
  const written = await harness(deps, ['--no-qmd'], JSON.stringify({ ...draft, rules }))
  if (written.code === 0) return
  const errors = connectErrors(written)
  const taken = errors.find((each) => each.path === 'profile.name' && each.kind === 'conflict')
  if (taken !== undefined) {
    throw new Refusal(
      `The Harness already has a Profile named ${DEMO_PROFILE} that this demo did not create (${taken.message}). worfy leaves it as it is: remove or rename it, then try again.`,
    )
  }
  // Its name was free, so an entry of that name has no Profile.
  if (errors.some((each) => each.kind === 'conflict') && (await deps.registeredRepos(DEMO_PROFILE)).length > 0) throw new Refusal(ENTRY_LEFT)
  throw new Refusal(`The Harness refused the demo project: ${errors.map((each) => each.message).join('; ')}`)
}

/**
 * Opens the demo, or leaves that to the window (`waits`) while the Project on screen may lose something.
 */
async function opened(deps: DemoDeps, projectId: string): Promise<{ waits?: true }> {
  return (await openUnlessUnsaved(deps.projects, projectId, deps.leaving)) ? {} : { waits: true }
}

/**
 * The demo of the record again: back in the list when it left it, and opened. One without its
 * Profile (its removal was cut short after that step) is connected again first, and its Orchestrator
 * opened as a new demo's is: its saved settings may be gone too.
 */
async function reopen(deps: DemoDeps, record: DemoRecord): Promise<CreateDemoResult> {
  if (!(await profileIsOurs(deps, record)) || (await profileMissing(deps, record.path))) {
    await connectDemo(deps, record.path)
    const added = await deps.projects.add(record.path, { keepActive: true, localOnly: true })
    if (added.status === 'rejected') return { ok: false, reason: added.reason }
    await deps.openOrchestrator(added.project.id, { ...CHEAPER_SETTINGS, ...COST_SETTINGS[record.cost] })
  }
  if (deps.projects.find(record.projectId) !== undefined) {
    return { ok: true, projectId: record.projectId, path: record.path, ...(await opened(deps, record.projectId)) }
  }
  const added = await deps.projects.add(record.path, { keepActive: true, localOnly: true })
  if (added.status === 'rejected') return { ok: false, reason: added.reason }
  if (added.project.id !== record.projectId) deps.state.setDemo({ ...record, projectId: added.project.id })
  return { ok: true, projectId: added.project.id, path: record.path, ...(await opened(deps, added.project.id)) }
}

/** Whether a `match` of the gate registry names the demo's folder, as given or with its parent's on-disk spelling. */
function namesFolder(match: string, folder: string): boolean {
  const same = (a: string, b: string): boolean => isInsidePath(a, b) && isInsidePath(b, a)
  return same(match, folder) || same(match, join(realpathOrSelf(dirname(folder)), basename(folder)))
}

/**
 * A record whose folder is gone (deleted by hand): its Project leaves the list and the record is
 * dropped. The Profile of that name is removed only when it is still the demo's: every gate
 * registry entry of it names the demo's folder. A Profile of that name over another repository
 * (the user removed the demo's and connected their own) stays, and step 4 refuses on the name.
 */
async function forget(deps: DemoDeps, record: Pick<DemoRecord, 'path' | 'profile'> & { projectId: string | null }): Promise<void> {
  if (!(await mayLeaveList(deps, record.projectId))) throw new Refusal(PAGES_STAY)
  if (record.projectId !== null && deps.projects.find(record.projectId) !== undefined) deps.projects.remove(record.projectId)
  if (!(await profileIsOurs(deps, record))) {
    deps.state.setDemo(null)
    return
  }
  const failed = await removeDemoProfile(deps, record.profile)
  if (failed !== null) {
    throw new Refusal(`The Profile ${record.profile} of the earlier demo, whose folder ${record.path} is gone, could not be removed: ${failed}`)
  }
  deps.state.setDemo(null)
}

/**
 * Whether the Profile `record.profile` is still the demo's: it has gate registry entries, and every
 * one of them names the demo's folder. The check before the demo's Profile is removed here, and
 * before the demo's folder is deleted (ticket 10, remove.ts).
 */
export async function profileIsOurs(deps: Pick<DemoDeps, 'registeredRepos'>, record: Pick<DemoRecord, 'profile' | 'path'>): Promise<boolean> {
  const repos = await deps.registeredRepos(record.profile)
  return repos.length > 0 && repos.every((match) => namesFolder(match, record.path))
}

/**
 * `project-connect --remove <profile> --no-qmd`; a Profile already gone is not a failure. Null when
 * it went, else the script's messages. A Harness that cannot be run, or is older than `--remove`,
 * throws with the reason.
 */
export async function removeDemoProfile(deps: Pick<DemoDeps, 'connect'>, profile: string): Promise<string | null> {
  const removed = await harness(deps, ['--remove', profile, '--no-qmd'], '')
  const errors = connectErrors(removed)
  if (removed.code === 0 || errors.every((each) => each.message.startsWith(`no profile ${profile}`))) return null
  return errors.map((each) => each.message).join('; ')
}

/**
 * Everything in `folder`, folder by folder and in no order, `.git` with its log, objects, hooks and
 * config included; a link is listed and not followed. Git's index is left out, since a `git status` of
 * anybody may rewrite it. Read in parts, so whoever takes no more of it stops the reading.
 */
async function* entriesOf(folder: string, prefix = ''): AsyncGenerator<{ name: string; path: string; entry: Dirent }> {
  for await (const entry of await opendir(folder)) {
    const name = `${prefix}/${entry.name}`
    if (name === '/.git/index') continue
    const path = join(folder, entry.name)
    yield { name, path, entry }
    if (entry.isDirectory()) yield* entriesOf(path, name)
  }
}

/**
 * What `folder` holds: how many entries, the bytes of its files, and a digest of names, contents and
 * links. With `kept`, null as soon as the folder is known to differ from it: contents are read only when
 * the entries and the bytes are the same, so never more than the creation wrote, whatever was added.
 */
async function contentOf(folder: string, kept?: DemoContent): Promise<DemoContent | null> {
  const found: { name: string; path: string; entry: Dirent }[] = []
  let bytes = 0
  for await (const each of entriesOf(folder)) {
    found.push(each)
    if (each.entry.isFile()) bytes += (await lstat(each.path)).size
    if (kept !== undefined && found.length > kept.entries) return null
  }
  if (kept !== undefined && (found.length !== kept.entries || bytes !== kept.bytes)) return null
  const hash = createHash('sha256')
  for (const { name, path, entry } of found.sort((one, other) => (one.name < other.name ? -1 : 1))) {
    const content = entry.isFile() ? createHash('sha256').update(await readFile(path)).digest('hex') : entry.isSymbolicLink() ? await readlink(path) : ''
    hash.update(`${JSON.stringify([name, entry.isDirectory(), entry.isSymbolicLink(), content])}\n`)
  }
  return { entries: found.length, bytes, digest: hash.digest('hex') }
}

/** Whether the folder of an unfinished creation is byte for byte as the creation left it, git's index too. */
async function untouched(deps: DemoDeps, creating: CreatingDemo): Promise<boolean> {
  try {
    if ((await contentOf(creating.path, creating.content))?.digest !== creating.content.digest) return false
    const status = await deps.git(['--no-optional-locks', 'status', '--porcelain'], creating.path)
    return status.code === 0 && status.stdout.trim() === ''
  } catch {
    // Not readable: it is not known to be only worfy's.
    return false
  }
}

/**
 * Removes what a creation that was cut short left, so that the name of its Profile and its folder are
 * free again. Only what both the record and the Profile name: a folder the Profile does not name (cut
 * before step 4, or a Profile of that name over another repository) stays, and the next name is taken.
 */
async function clearUnfinished(deps: DemoDeps): Promise<void> {
  const creating = deps.state.creatingDemo()
  if (creating === null || !(await profileIsOurs(deps, { profile: DEMO_PROFILE, path: creating.path }))) return
  deps.progress?.('Removing what an unfinished creation left')
  const left: UnfinishedDemo = { path: creating.path, projectId: deps.projects.list().find((project) => namesFolder(project.path, creating.path))?.id ?? null }
  if (!existsSync(left.path)) return forget(deps, { ...left, profile: DEMO_PROFILE })
  // Nothing is deleted for a creation that the entry would refuse.
  if (await profileMissing(deps, left.path)) throw new Refusal(ENTRY_LEFT)
  if (!(await mayLeaveList(deps, left.projectId))) throw new Refusal(PAGES_STAY)
  const result = await deps.removeUnfinished(left, await untouched(deps, creating))
  if (result.removed) return
  throw new Refusal(
    result.reason ??
      `worfy was closed before it finished creating the demo in ${left.path}, and that folder changed since, or a Session or Terminal works in it. Nothing was removed: move what you need out of the folder and try again, or press Confirm to delete it.`,
  )
}

/** What this call made, for the rollback. */
interface Made {
  /** `creatingDemo` as it was before this call wrote its own; undefined: not written yet. */
  creatingBefore?: CreatingDemo | null
  folder: string | null
  profile: string | null
  projectId: string | null
  previousActiveId: string | null
}

/**
 * Undoes what this call made, the last first; returns what could not be undone. The person may have opened the demo
 * while it was made and typed into a page there: when they stay, all of it stays, and the next creation removes it
 * (clearUnfinished). Another Project they opened meanwhile stays on screen.
 */
async function undo(deps: DemoDeps, made: Made): Promise<string[]> {
  if (!(await mayLeaveList(deps, made.projectId))) return ['the demo project stays as it is, with the page that has unsaved changes; the next "Create demo project" removes it first']
  const left: string[] = []
  if (made.projectId !== null) {
    try {
      const previous = made.previousActiveId
      if (previous !== null && deps.projects.find(previous) !== undefined && deps.projects.active()?.id === made.projectId) deps.projects.select(previous)
      if (deps.projects.find(made.projectId) !== undefined) deps.projects.remove(made.projectId)
    } catch (error) {
      left.push(`the Project stays in the list (${messageOf(error)})`)
    }
  }
  if (made.profile !== null) {
    try {
      const removed = await deps.connect(['--remove', made.profile, '--no-qmd'], '')
      if (removed.code !== 0) left.push(`the Profile ${made.profile} stays (${connectErrors(removed).map((each) => each.message).join('; ')})`)
    } catch (error) {
      left.push(`the Profile ${made.profile} stays (${messageOf(error)})`)
    }
  }
  if (made.folder !== null) {
    try {
      removeTree(made.folder)
    } catch (error) {
      left.push(`the folder ${made.folder} stays (${messageOf(error)})`)
    }
  }
  try {
    // The Profile may still be there: it could not be removed, or the script was killed while it wrote
    // it. Then the record stays, and the next creation removes the Profile (clearUnfinished).
    if (made.creatingBefore !== undefined && made.folder !== null && !(await profileIsOurs(deps, { profile: DEMO_PROFILE, path: made.folder }))) {
      deps.state.setCreatingDemo(made.creatingBefore)
    }
  } catch (error) {
    // The record stays, and removes nothing without the Profile.
    console.warn('[getting-started] the record of the unfinished creation stays', error)
  }
  return left
}

/** Runs git in the demo's folder; a failure is the reason. */
async function git(deps: DemoDeps, folder: string, args: readonly string[]): Promise<void> {
  const run = await deps.git(args, folder)
  if (run.code !== 0) throw new Error(`git ${args.filter((arg) => !arg.startsWith('-')).join(' ')} failed: ${lastLine(run.stderr) || lastLine(run.stdout) || `exit code ${String(run.code)}`}`)
}

/** Steps 3–7, recording in `made` what they make. */
async function build(deps: DemoDeps, made: Made): Promise<CreateDemoResult> {
  const step = (text: string): void => deps.progress?.(text)

  step('Creating the folder')
  const folder = claimFolder(deps.home)
  made.folder = folder

  step('Writing the files')
  const template = demoTemplate({ root: folder, profileName: DEMO_PROFILE })
  for (const [file, text] of Object.entries(template.files)) {
    const target = join(folder, ...file.split('/'))
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, text)
  }

  step('Making the first commit')
  await git(deps, folder, ['init', '-b', 'main'])
  await git(deps, folder, ['add', '-A'])
  // The author is the user's; a signing setup or a hook of the user's git template is not asked for
  // this one commit: a passphrase prompt would hold the creation with no one to answer it.
  await git(deps, folder, ['-c', 'commit.gpgsign=false', 'commit', '--no-verify', '-q', '-m', 'Demo project'])

  const content = await contentOf(folder)
  if (content === null) throw new Error(`${folder} could not be read`)
  made.creatingBefore = deps.state.creatingDemo()
  deps.state.setCreatingDemo({ path: folder, content })
  await connectDemo(deps, folder)
  made.profile = DEMO_PROFILE

  step('Adding the project')
  made.previousActiveId = deps.projects.active()?.id ?? null
  const listed = new Set(deps.projects.list().map((project) => project.id))
  const added = await deps.projects.add(folder, { keepActive: true, localOnly: true })
  if (added.status === 'rejected') throw new Refusal(added.reason)
  const projectId = added.project.id
  if (!listed.has(projectId)) made.projectId = projectId

  step('Opening the Orchestrator')
  await deps.openOrchestrator(projectId, CHEAPER_SETTINGS)
  const how = await opened(deps, projectId)

  deps.state.setDemo({ projectId, path: folder, profile: DEMO_PROFILE, cost: 'cheaper' })
  return { ok: true, projectId, path: folder, ...how }
}

/** Creates the Demo project, or answers with the one there is. Never throws: a failure is `{ ok: false, reason }`. */
export async function createDemo(deps: DemoDeps): Promise<CreateDemoResult> {
  try {
    const record = deps.state.demo()
    const there = record !== null && existsSync(record.path)
    if (there && ((await profileIsOurs(deps, record)) || holdsDemo(record.path))) return await reopen(deps, record)
    refuseTemporary(deps)
    await requireAuthor(deps)
    // Another folder lies where the demo was, and the Harness does not call it the demo: only the record goes.
    if (there) deps.state.setDemo(null)
    else if (record !== null) await forget(deps, record)
    await clearUnfinished(deps)
  } catch (error) {
    return { ok: false, reason: messageOf(error) }
  }

  const made: Made = { folder: null, profile: null, projectId: null, previousActiveId: null }
  try {
    return await build(deps, made)
  } catch (error) {
    const left = await undo(deps, made)
    const reason = messageOf(error) || 'the demo project could not be created'
    return { ok: false, reason: left.length > 0 ? `${reason}. Not undone: ${left.join('; ')}.` : reason }
  }
}

/** The native dialog about a folder and the git worktrees elsewhere that lose their repository with it; true only for "Confirm". */
export type ConfirmFolder = (folder: string, worktrees: readonly string[]) => Promise<boolean>

/** The question before the demo leaves the list with a page that may lose something; true only for "Remove and lose the changes". */
export type MayClose = (projectId: string) => Promise<boolean>

/** The creations and the removals of the demo, one after another: each reads what the one before it left. */
export class DemoQueue {
  private last: Promise<unknown> = Promise.resolve()

  run<T>(work: () => Promise<T>): Promise<T> {
    const task = this.last.catch(() => undefined).then(work)
    this.last = task
    return task
  }
}

/** One creation at a time: a call while one runs gets that one's answer. It waits for a removal that runs (`queue`). */
export class DemoCreator {
  private running: Promise<CreateDemoResult> | null = null

  /** `deps` is asked on each creation, so building the creator does no I/O. */
  constructor(
    private readonly deps: (confirm: ConfirmFolder, mayClose: MayClose) => DemoDeps,
    private readonly queue: DemoQueue,
  ) {}

  /** `confirm` asks before the folder of an unfinished creation goes with what the user put there, `mayClose` before pages with unsaved changes close. */
  create(confirm: ConfirmFolder, mayClose: MayClose): Promise<CreateDemoResult> {
    this.running ??= this.queue.run(() => createDemo(this.deps(confirm, mayClose))).finally(() => {
      this.running = null
    })
    return this.running
  }
}

/** A live Session of the demo's Orchestrator, as much of it as the cost switch changes. */
export interface CostSession {
  configure(change: SettingsChange): Promise<SessionSettings>
}

export interface CostDeps {
  state: Pick<GettingStartedState, 'demo' | 'setDemo' | 'read'>
  /** The id of the Project's Orchestrator Node in its Layout; null when it has none yet. */
  orchestratorNode: (projectId: string) => string | null
  /** Where the picks of a Node are kept (src/main/agent/session-settings.ts). */
  settings: {
    read(projectId: string, nodeId: string): SessionSettings | undefined
    write(projectId: string, nodeId: string, settings: SessionSettings): void
  }
  /**
   * The live Session of the Orchestrator behind `nodeId`, once one that is starting has started;
   * null when the Orchestrator is not open. Opens none.
   */
  liveSession: (projectId: string, nodeId: string) => Promise<CostSession | null>
}

/** The reason setCost answers when the live Session refused the change; `<reason>` is its error. */
export const costNotAppliedReason = (reason: string): string =>
  `Saved for the next start of the Orchestrator; its running Session kept its settings: ${reason}`

/**
 * Sets the cost of the demo (decision 5): the Node's saved picks, its live Session, the record.
 * Answers the state. When the live Session refuses the change, the pick stays saved and recorded
 * (its next start takes it) and the call rejects with costNotAppliedReason, for the switch's line.
 */
export async function setDemoCost(deps: CostDeps, cost: DemoCost): Promise<GettingStartedSnapshot> {
  const record = deps.state.demo()
  if (record === null) throw new Error('there is no demo project')
  const change = COST_SETTINGS[cost]
  const nodeId = deps.orchestratorNode(record.projectId)
  let refused: string | null = null
  if (nodeId !== null) {
    // Saved before the live Session is looked for: one that starts in between starts with these.
    deps.settings.write(record.projectId, nodeId, { ...(deps.settings.read(record.projectId, nodeId) ?? DEFAULT_SETTINGS), ...change })
    const session = await deps.liveSession(record.projectId, nodeId)
    try {
      await session?.configure(change)
    } catch (error) {
      refused = messageOf(error) || 'no reason given'
    }
  }
  const now = deps.state.demo()
  if (now !== null && now.projectId === record.projectId) deps.state.setDemo({ ...now, cost })
  if (refused !== null) throw new Error(costNotAppliedReason(refused))
  return deps.state.read()
}

/** The cost switch of the app: one call at a time, so of two calls in a row the second one wins. */
export class DemoCostSwitch {
  private last: Promise<unknown> = Promise.resolve()

  /** `deps` is asked on each call, so building the switch does no I/O. */
  constructor(private readonly deps: () => CostDeps) {}

  set(cost: DemoCost): Promise<GettingStartedSnapshot> {
    const task = this.last.catch(() => undefined).then(() => setDemoCost(this.deps(), cost))
    this.last = task
    return task
  }
}
