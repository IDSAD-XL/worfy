// Connecting a Project to the Harness (worfy-harness ticket 24; ADR-0042, ADR-0045): the steps of
// the "Add project" dialog in main.
//
// 1. The folder, only read (`git rev-parse`, work-tree.ts): a git repository — a subfolder or a linked worktree
//    resolves to its root, as ProjectStore does —, or a folder outside git with at least two git
//    repositories among its direct subfolders (`multi-repo`, like another project of the owner). A folder the Harness
//    already knows (`bin/profile -C` exits 0; for a multi-repo folder with `_resolved.workspace`)
//    needs no draft: the caller adds it to the list at once. A `bin/profile` that gave no answer (not
//    started, no node, stopped at its time limit) is the step's error, not a new folder (profileKnows).
// 2. The mode: Full or Silent; a multi-repo folder is Silent only.
// 3. The Harness check, from the same installer state as the first-run screen (worfy-harness ticket
//    19): the plugin installed, enabled, of this build's version. Otherwise no Session starts.
// 4. The draft: first `bin/project-connect --facts <folder>` reads what only a command could tell
//    (remotes, branches; owner decision 2026-10-09), then a single request of a Vendor's agent in the
//    folder (the oneShot part of its driver, ADR-0094; Claude Code in the first release, spec decision
//    6 of worfy-multi-vendor) gets `/worfy:connect-project <folder> <mode> --draft-only` with those
//    facts as data, the draft schema (without `$schema` and `$id`: sessionSchema) as its structured
//    answer, and only the read-only tools of DRAFT_TOOLS: the driver takes away Bash and every tool
//    that writes or reaches out, and refuses anything outside DRAFT_TOOLS. The answer is
//    checked against the whole schema of the file by `bin/project-connect --schema-only`; worfy then
//    sets what it owns (applyChoices: the mode, the Workflow folder, and in Silent mode `attribution`
//    off as the form's starting value) and asks `--check` for the form.
//    The request runs outside the folder, in worfy's own folder (`runDir`, <WORFY_DATA_DIR>/terminal-ai),
//    reads the folder as an extra one (`readFolders`; a read outside it, the cwd and the Harness plugin's
//    folder is refused, src/main/vendors/claude/read-guard.ts), loads the Harness plugin (`harness`) for
//    the skill and keeps no transcript (`ephemeral`). Claude Code
//    registers a request under its cwd and keeps its transcript under the cwd's folder of
//    ~/.claude/projects: a draft run in the folder became a history Session of the Project once the folder
//    was connected — a Session the person never started, holding the draft's prompt (contract test
//    test/contract/profile-draft-session.test.ts, red at first). The story request does the same
//    (src/main/stories/one-shot.ts). With its cwd elsewhere, the request reads the folder by absolute
//    paths, which its first message asks for (draftMessage).
// 5./6. The form's checks and the write go through `bin/project-connect` only (ADR-0002: worfy
//    changes workflow state only with the Harness's tools); worfy writes nothing itself — not in the
//    Harness home and never in the Project's repositories (ADR-0005). After the write `bin/profile -C`
//    must know the folder, and the caller adds it to the list.
//
// The GitHub account of the form (worfy-harness ticket 25): the accounts gh knows for the hosts of
// the folder's `origin` remotes and their write access (src/main/github/accounts.ts). The choice
// goes into the draft and is written with it; there is no write of its own.
//
// Everything that reaches outside — git, gh, the two Harness scripts, the installer, the agent of the
// draft, the list — comes in through ConnectDeps, so the contract test runs the steps with stand-ins.
// connectScriptRunner is the app's `connect`: it starts bin/project-connect through the shared
// launcher of the Harness scripts (src/main/workflow/profile.ts), as `node <script>`.
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { HarnessStatus } from '../../shared/ipc/harness'
import type { ConnectFolder, ConnectMode, DraftIssue, GithubAccountsStep, ProfileDraft } from '../../shared/ipc/projects'
import { FollowedCalls } from '../followed-calls'
import { readGithubAccounts } from '../github/accounts'
import { defaultAttribution } from '../harness/attribution'
import type { GhRunner } from '../github/prs'
import { scriptEnv, type HarnessLocation } from '../harness/locate'
import type { HarnessScriptEnv } from '../harness/script-env'
import type { OneShot } from '../vendors/one-shot'
import { environmentExit, runHarnessScript, scriptFailureDetail, type ProfileRun, type ProfileRunner, type SpawnProcess } from '../workflow/profile'
import { realpathOrSelf } from './real-path'
import { insideUserTemp } from './temp-folder'
import type { GitRunner } from './store'
import { couldNotRead, topLevelOf, workTreeOf, type GitRefusal } from './work-tree'

/**
 * The only tools the draft Session uses: it reads files and answers with its structured output. The
 * oneShot part of the driver takes every other tool away (the Claude driver: ONE_SHOT_DISALLOWED_TOOLS).
 */
export const DRAFT_TOOLS: readonly string[] = Object.freeze(['Read', 'Glob', 'Grep'])

/** One run of a Harness script: its exit code (null when killed) and output. */
export interface ScriptRun {
  code: number | null
  stdout: string
  stderr: string
}

/** Runs `bin/project-connect` with `args` and `stdin`; rejects only when it cannot be started. */
export type ConnectScript = (args: readonly string[], stdin: string) => Promise<ScriptRun>

/** How long bin/project-connect may take for the facts and the checks. */
export const CONNECT_TIMEOUT_MS = 120_000

/**
 * How long the write (bin/project-connect with no arguments) may take: after its commit it may run
 * bin/qmd-collections, which indexes the Project — as long as setupCollections allows that script
 * (src/main/harness/qmd.ts). Killed at 120 s, it would leave the Profile committed and the folder
 * out of the list (worfy-windows ticket 30).
 */
export const CONNECT_WRITE_TIMEOUT_MS = 30 * 60_000

/** The time limit of one bin/project-connect call: the write (no arguments) gets CONNECT_WRITE_TIMEOUT_MS. */
export const connectTimeoutMs = (args: readonly string[]): number => (args.length === 0 ? CONNECT_WRITE_TIMEOUT_MS : CONNECT_TIMEOUT_MS)

export interface ConnectScriptSource {
  /** The Harness on the machine, looked for on every run (src/main/harness/locate.ts). */
  harness: () => HarnessLocation
  /** The login shell's environment (src/main/agent/env.ts): node is on its PATH. */
  env: () => Promise<HarnessScriptEnv>
  /** node's spawn when absent; a test hands one that records the call. */
  spawn?: SpawnProcess
  /** One limit for every call; CONNECT_TIMEOUT_MS, and CONNECT_WRITE_TIMEOUT_MS for the write, when absent. */
  timeoutMs?: number
  /** Asked on each run: a running script is killed when it aborts; the app aborts it on quit (src/main/ipc/projects.ts). */
  signal?: () => AbortSignal
  /** runHarnessScript when absent; a test hands one that records the options a call gets. */
  run?: typeof runHarnessScript
}

/**
 * The app's ConnectScript: `bin/project-connect` of the Harness on the machine, with HARNESS_HOME,
 * started as every Harness script is (runHarnessScript): `node <script> …`, never the file itself,
 * which Windows cannot run by its `#!` line (worfy-windows ticket 30).
 */
export function connectScriptRunner(source: ConnectScriptSource): ConnectScript {
  return async (args, stdin) => {
    const harness = source.harness()
    const env = scriptEnv(harness, await source.env())
    return (source.run ?? runHarnessScript)(join(harness.binDir, 'project-connect'), args, env, {
      stdin,
      timeoutMs: source.timeoutMs ?? connectTimeoutMs(args),
      spawn: source.spawn,
      signal: source.signal?.(),
    })
  }
}

/** What adding the folder to the list answered (ProjectStore.add, through the caller). */
export type AddOutcome = { status: 'added'; projectId: string; notice: string | null } | { status: 'rejected'; reason: string }

export interface ConnectDeps {
  git: GitRunner
  /** The app's gh, for the GitHub account step: the same executable and environment as its other gh calls. */
  gh: GhRunner
  /** `bin/profile` of the Harness on the machine. */
  profile: ProfileRunner
  /**
   * The gate registry files bin/profile of the same Harness reads, in its order
   * (profileRegistryFiles): when none of them exists, an exit 1 of bin/profile is a fresh Harness,
   * not a failure (profileKnows).
   */
  gateRegistries: () => Promise<readonly string[]>
  /** `bin/project-connect` of the Harness on the machine. */
  connect: ConnectScript
  /** The installer's state (src/main/harness/install.ts), as the first-run screen reads it. */
  harness: () => Promise<HarnessStatus>
  /** The single request of the draft: vendorDriver(<vendor>).oneShot, or one over the fake agent in tests. */
  oneShot: OneShot
  /**
   * worfy's own folder outside every Project the draft's request runs in (<WORFY_DATA_DIR>/terminal-ai);
   * made before the request.
   */
  runDir: () => string
  /** harness/profiles/draft.schema.json of the Harness this build carries, as the file has it; the Session gets `sessionSchema` of it. */
  draftSchema: () => Record<string, unknown>
  /**
   * Puts the folder into the list and makes it active; with `keepActive` the active Project of
   * this Machine stays as it is: the caller opens the new one itself (openUnlessUnsaved, open.ts), or is a Linked machine.
   */
  add: (root: string, options: { keepActive: boolean }) => Promise<AddOutcome>
  /** Where a reason goes besides the answer; console.warn by default. */
  log?: (message: string) => void
  /** Whether a folder lies inside %TEMP% of Windows (worfy-windows ticket 61); insideUserTemp by default. */
  insideTemp?: (path: string) => boolean
}

// ── step 1: the folder ─────────────────────────────────────────────────────────

export type FolderInspection = { ok: true; folder: ConnectFolder } | { ok: false; reason: string }

/** The repository a checkout is of: a linked worktree shares the main repository's .git folder, whose parent is the repository root. */
const repositoryOf = (toplevel: string, commonDir: string): string => realpathOrSelf(basename(commonDir) === '.git' ? dirname(commonDir) : toplevel)

/**
 * The repository of the checkout `dir` is the root of (`dir` itself, or for a linked worktree the main repository), null when
 * `dir` is no such root, or why git could not tell of a folder with a `.git`.
 */
async function repositoryRoot(dir: string, git: GitRunner): Promise<string | GitRefusal | null> {
  const tree = await workTreeOf(dir, git)
  if (tree.kind === 'refused') return existsSync(join(dir, '.git')) ? tree : null
  return tree.kind === 'work-tree' && tree.toplevel !== '' && realpathOrSelf(tree.toplevel) === realpathOrSelf(dir) ? repositoryOf(tree.toplevel, tree.commonDir) : null
}

/** What git could not read in a folder outside git: the first one with git's words, the others counted. */
function unreadIn(refused: NonNullable<ConnectFolder['refused']>): string {
  const [first, ...others] = refused
  if (first === undefined) return ''
  return `git could not read ${first.name} in it${others.length === 0 ? '' : ` and ${others.length} more`}: ${first.why}`
}

/** The kind of the folder the user picked; only reads. */
export async function inspectFolder(folder: string, git: GitRunner): Promise<FolderInspection> {
  try {
    if (!statSync(folder).isDirectory()) return { ok: false, reason: `${folder} is not a folder.` }
  } catch {
    return { ok: false, reason: `${folder} does not exist.` }
  }
  const tree = await workTreeOf(folder, git)
  if (tree.kind === 'refused') return { ok: false, reason: couldNotRead(folder, tree) }
  const outOfTree = `${folder} is inside a git repository but not in its working tree.`
  // A bare repository in `.git` of this very folder has its worktrees beside it: they are looked for below.
  const bareInside = tree.kind === 'work-tree' && tree.toplevel === '' && basename(tree.commonDir) === '.git' && realpathOrSelf(dirname(tree.commonDir)) === realpathOrSelf(folder)
  if (tree.kind === 'work-tree' && !bareInside) {
    const { toplevel, commonDir } = tree
    if (toplevel === '') return { ok: false, reason: outOfTree }
    const root = repositoryOf(toplevel, commonDir)
    // A notice names every folder in the spelling of the root it connects (git prints `C:/…` on Windows).
    let notice: string | null = null
    const picked = realpathOrSelf(folder)
    if (root !== realpathOrSelf(toplevel)) notice = `${realpathOrSelf(toplevel)} is a worktree of ${root}; the repository root is connected instead.`
    else if (picked !== root) notice = `${picked} is inside the repository ${root}; the repository root is connected instead.`
    return { ok: true, folder: { kind: 'git', root, repos: [{ name: basename(root) || root, path: root }], notice } }
  }

  // Outside a working tree: the direct subfolders that are repository roots.
  const root = realpathOrSelf(folder)
  let names: string[]
  try {
    names = readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
      .sort()
  } catch (error) {
    return { ok: false, reason: `${folder} cannot be read: ${error instanceof Error ? error.message : String(error)}` }
  }
  const roots = await Promise.all(names.map(async (name) => ({ name, root: await repositoryRoot(join(root, name), git) })))
  const found = roots.flatMap(({ name, root: path }) => (typeof path === 'string' ? [{ name, path }] : []))
  const refused = roots.flatMap(({ name, root: refusal }) => (refusal !== null && typeof refusal === 'object' ? [{ name, why: refusal.why }] : []))
  // A worktree is not a repository of its own: bin/profile takes it for the main one, so an entry for it would match nothing.
  const repos = found.filter((repo) => repo.path === realpathOrSelf(join(root, repo.name)))
  if (repos.length >= 2) return { ok: true, folder: { kind: 'multi-repo', root, repos, notice: null, ...(refused.length === 0 ? {} : { refused }) } }
  if (refused.length > 0) return { ok: false, reason: `${folder} is not a git repository itself, and ${unreadIn(refused)}` }
  const only = repos[0] ?? found[0]
  if (bareInside && only === undefined) return { ok: false, reason: outOfTree }
  // To choose a bare repository in `.git` of this very folder would lead back here.
  const bareHere = only !== undefined && repos.length === 0 && only.path === root
  return {
    ok: false,
    reason: bareHere
      ? `${folder} holds a bare repository, which has no files of its own, and its worktrees: choose a worktree, such as ${join(root, only.name)}. The Project is then the folder of that repository, with all its worktrees.`
      : only !== undefined
        ? `${folder} is not a git repository and holds only ${repos.length === 1 ? 'one' : 'worktrees'}: choose the repository ${only.path} itself.`
        : `${folder} is not a git repository and holds no repositories. Choose the folder of a git repository, or the folder above the repositories of one project. "git init" in a folder makes it a repository.`,
  }
}

/**
 * Whether the Harness already knows the folder: `bin/profile -C <root>` exits 0 (a multi-repo folder
 * also needs `_resolved.workspace`). "Not known" is exit 3 (no registered project), and exit 1 while
 * none of `registries` exists — the gate registry files bin/profile reads, the new one and the old
 * ~/.claude/gate/config.json (profileRegistryFiles): a fresh Harness, whose bin/profile then says
 * its resolver could not read the registry; bin/project-connect creates it with the first Project.
 * A broken old registry is there, so its exit 1 is an error, and no new registry shadows it. Everything else throws (worfy-windows ticket 30), because the folder is then not "new"
 * and the caller says why it cannot tell: the script was not started (no script, no node —
 * HarnessScriptStartError —, ENOENT), the system found no interpreter for it (exit code 127 or 126),
 * it was killed at its time limit or by a signal (code null), or it failed with another code — exit
 * 1 with the registry there is a broken registry, a broken profile.json of a registered project or a
 * crash, and a draft for such a folder would only fail at the write ("the name is taken").
 */
export async function profileKnows(folder: ConnectFolder, profile: ProfileRunner, registries: readonly string[]): Promise<boolean> {
  let run: ProfileRun
  try {
    run = await profile(folder.root, ['-C', folder.root, '--json'])
  } catch (error) {
    throw new Error(`bin/profile could not be run: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
  }
  if (run.code === null) {
    throw new Error(run.signal ? `bin/profile was ended by ${run.signal}` : 'bin/profile did not answer in time and was stopped')
  }
  if (environmentExit(run.code)) {
    const detail = scriptFailureDetail(run.stderr)
    throw new Error(`bin/profile could not be run: exit code ${String(run.code)}${detail ? `: ${detail}` : ''}`)
  }
  if (run.code === 3) return false
  if (run.code === 1 && !registries.some((registry) => existsSync(registry))) return false
  if (run.code !== 0) {
    const detail = scriptFailureDetail(run.stderr)
    throw new Error(`bin/profile failed with exit code ${String(run.code)}${detail ? `: ${detail}` : ''}`)
  }
  if (folder.kind === 'git') return true
  try {
    const parsed = JSON.parse(run.stdout) as { _resolved?: { workspace?: unknown } }
    return typeof parsed._resolved?.workspace === 'string' && parsed._resolved.workspace !== ''
  } catch {
    return false
  }
}

/** profileKnows failed because the profile script is not on disk: no Harness script, or a start that found no file. */
function missingScript(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause : undefined
  return typeof cause === 'object' && cause !== null && (cause as { code?: unknown }).code === 'ENOENT'
}

// ── step 3: the Harness ───────────────────────────────────────────────────────

const lastLine = (text: string): string =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .at(-1) ?? text

/** Why the Harness stops the connection, or null when the plugin of this build is installed and enabled. */
export function harnessBlocker(status: HarnessStatus): string | null {
  const { state } = status
  switch (state.kind) {
    case 'installed':
      return state.enabled ? null : `The Harness plugin ${state.version} is installed but disabled. Enable it on the first-run screen.`
    case 'not-installed':
      return 'The Harness plugin is not installed. Install it on the first-run screen.'
    case 'outdated':
      // The same semver from another commit has no order (worfy-harness ticket 67): replace, not update.
      return state.sameVersion
        ? `The Harness plugin is ${state.from ?? 'of another version'}, and worfy carries ${state.to}, the same version from another build. Replace it on the first-run screen if this build is the newer one.`
        : `The Harness plugin is ${state.from ?? 'of another version'}, and worfy carries ${state.to}. Update it on the first-run screen.`
    case 'error':
      return `The Harness check failed at "${state.step}": ${lastLine(state.reason)}`
  }
}

// ── step 4: the draft Session ───────────────────────────────────────────────

/**
 * The first message of the draft Session; a folder with a space goes in double quotes. The request
 * runs outside the folder, so the message asks for absolute paths under it: Glob and Grep without a
 * path look in the cwd. The facts of `bin/project-connect --facts` follow as JSON: what the Session
 * would otherwise need a command for.
 */
export function draftMessage(root: string, mode: ConnectMode, facts: unknown): string {
  const folder = /\s/.test(root) ? `"${root}"` : root
  return [
    `/worfy:connect-project ${folder} ${mode} --draft-only`,
    '',
    `The folder is not your working directory: read its files by absolute paths under ${root}, and give Glob and Grep that folder as their path.`,
    '',
    'Facts of the repositories, read by bin/project-connect --facts (run no commands; use these):',
    '```json',
    JSON.stringify(facts, null, 2),
    '```',
  ].join('\n')
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

// Where a draft-07 schema holds other schemas: one schema or a list of them, and schemas by name.
// Everything else is data — `enum`, `const`, `default`, and the names under `properties`.
const SCHEMA_OR_LIST: ReadonlySet<string> = new Set(['additionalItems', 'additionalProperties', 'allOf', 'anyOf', 'contains', 'else', 'if', 'items', 'not', 'oneOf', 'propertyNames', 'then'])
const SCHEMAS_BY_NAME: ReadonlySet<string> = new Set(['definitions', 'dependencies', 'patternProperties', 'properties'])

const innerSchema = (value: unknown): unknown => (isRecord(value) ? sessionSchema(value) : value)

/**
 * The draft schema as the Session gets it: a copy without `$schema` and `$id`, in the schema and in
 * every schema inside it. Claude Code checks `--json-schema` with a validator that knows draft-07
 * only: on the `$schema` of draft 2020-12 it exits before the first request to the model ("no schema
 * with key or ref …", Claude Code 2.1.291). The file keeps both keys for its other readers
 * (`bin/project-connect`). A field of the draft that is itself called `$id` stays.
 */
export function sessionSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const copy: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(schema)) {
    if (key === '$schema' || key === '$id') continue
    if (SCHEMA_OR_LIST.has(key)) copy[key] = Array.isArray(value) ? value.map(innerSchema) : innerSchema(value)
    else if (SCHEMAS_BY_NAME.has(key) && isRecord(value)) copy[key] = Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, innerSchema(inner)]))
    else copy[key] = value
  }
  return copy
}

// ── what worfy owns in a draft ─────────────────────────────────────────────

export interface DraftChoices {
  folder: ConnectFolder
  mode: ConnectMode
  /** The Workflow folder the user chose; null for the default one. */
  workflowFolder: string | null
}

const recordAt = (value: Record<string, unknown>, key: string): Record<string, unknown> => (isRecord(value[key]) ? { ...value[key] } : {})

/**
 * The draft with the values worfy owns set over what the Session proposed: the mode and the Workflow
 * folder of step 2 (Full: none; Silent: the chosen one, by default the multi-repo folder itself or
 * null for `<HARNESS_HOME>/projects/<name>/workflow/`), `worktree.root` under the repository's
 * `.claude/worktrees/` (null over several repositories: a tree outside the repository is not
 * supported yet), no `language.reports` (the language of reports is the user's, in
 * `$HARNESS_HOME/user.json`, not the Project's: worfy-neutral 08), no GitHub account (chosen later),
 * and the profile name in every gate entry. In Silent mode `attribution` starts as the default of the
 * mode, `off`, whatever the Session proposed (ADR-0061): the form shows it, and what the person picks
 * there is written as picked — this runs once, on the Session's answer, never on the form's draft.
 * In Full mode `attribution` and every other field stay as proposed.
 */
export function applyChoices(draft: ProfileDraft, choices: DraftChoices): ProfileDraft {
  const profile = { ...draft.profile }
  const { folder, mode } = choices
  profile.mode = mode
  if (mode === 'silent') profile.attribution = defaultAttribution('silent')
  const workflow = recordAt(profile, 'workflow')
  workflow.folder = mode === 'full' ? null : (choices.workflowFolder ?? (folder.kind === 'multi-repo' ? folder.root : null))
  profile.workflow = workflow
  const worktree = recordAt(profile, 'worktree')
  worktree.root = folder.kind === 'git' ? join(folder.root, '.claude', 'worktrees') + '/' : null
  profile.worktree = worktree
  const language = recordAt(profile, 'language')
  delete language.reports
  profile.language = language
  profile.github = { ...recordAt(profile, 'github'), account: null }
  const name = profile.name
  const gate = draft.gate.map((entry) => ({ ...entry, profile: name }))
  return { profile, rules: draft.rules, gate }
}

// ── the connector ─────────────────────────────────────────────────────────────

export type InspectOutcome = { status: 'rejected'; reason: string } | { status: 'known'; folder: ConnectFolder } | { status: 'new'; folder: ConnectFolder }

export type DraftOutcome =
  | { status: 'draft'; draft: ProfileDraft; issues: DraftIssue[] }
  | { status: 'harness'; reason: string }
  | { status: 'refused'; reason: string }
  | { status: 'stopped' }
  | { status: 'failed'; reason: string; issues: DraftIssue[] }

export type WriteOutcome =
  | { status: 'added'; projectId: string; notice: string | null }
  | { status: 'refused'; issues: DraftIssue[] }
  | { status: 'rejected'; reason: string }

export interface DraftInput {
  draftId: string
  root: string
  mode: ConnectMode
  workflowFolder: string | null
}

/** The refusal of Full mode for a folder above several repositories (ADR-0045). */
export const MULTI_REPO_FULL =
  'A project over several repositories is always in Silent mode: its workflow files cannot live in one of the repositories.'

const issueList = (value: unknown): DraftIssue[] =>
  isRecord(value) && Array.isArray(value.errors)
    ? value.errors.filter(isRecord).map((issue) => ({ path: String(issue.path ?? ''), kind: String(issue.kind ?? ''), message: String(issue.message ?? '') }))
    : []

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

const describeIssues = (issues: readonly DraftIssue[]): string =>
  issues
    .slice(0, 3)
    .map((issue) => `${issue.path || 'draft'}: ${issue.message}`)
    .join('; ') + (issues.length > 3 ? `; and ${issues.length - 3} more` : '')

export class ProjectConnector {
  /** The drafts being written now, by the dialog's draftId. */
  private readonly running = new Map<string, { stop: AbortController }>()
  /** For the dialog of a Linked machine whose wait for a draft the link gave up. */
  private readonly drafts = new FollowedCalls<DraftOutcome>()

  constructor(private readonly deps: ConnectDeps) {}

  /** Whether the Harness step stops the dialog (harnessBlocker); an installer that cannot answer does not count. */
  private async harnessStops(): Promise<boolean> {
    try {
      return harnessBlocker(await this.deps.harness()) !== null
    } catch {
      return false
    }
  }

  private log(message: string): void {
    ;(this.deps.log ?? ((text: string) => console.warn(text)))(message)
  }

  /** Step 1: the kind of the folder, and whether the Harness knows it already. */
  async inspect(path: string): Promise<InspectOutcome> {
    const inspected = await inspectFolder(path, this.deps.git)
    if (!inspected.ok) return { status: 'rejected', reason: inspected.reason }
    let known: boolean
    try {
      known = await profileKnows(inspected.folder, this.deps.profile, await this.deps.gateRegistries())
    } catch (error) {
      // No profile script because no Harness is installed (or it is one the Harness step stops at):
      // the folder goes on to the dialog as before, and its Harness step says what to do.
      if (missingScript(error) && (await this.harnessStops())) return this.newFolder(inspected.folder)
      // Not "new": the form would draft a Profile the Harness may already have (worfy-windows ticket 30).
      return { status: 'rejected', reason: `The Harness could not tell whether it knows ${inspected.folder.root}: ${error instanceof Error ? error.message : String(error)}` }
    }
    return known ? { status: 'known', folder: inspected.folder } : this.newFolder(inspected.folder)
  }

  /**
   * A folder for the dialog, marked when its root lies inside %TEMP% of Windows: the Folder step
   * warns (worfy-windows ticket 61). A known folder skips the dialog; its gate badge carries the sign.
   */
  private newFolder(folder: ConnectFolder): InspectOutcome {
    return { status: 'new', folder: (this.deps.insideTemp ?? insideUserTemp)(folder.root) ? { ...folder, insideTemp: true } : folder }
  }

  /** The GitHub account step: the accounts of the hosts of the folder's origins and their write access. */
  async accounts(root: string): Promise<GithubAccountsStep> {
    const inspected = await inspectFolder(root, this.deps.git)
    if (!inspected.ok) return { status: 'failed', reason: inspected.reason }
    return readGithubAccounts(inspected.folder.repos, { git: this.deps.git, gh: this.deps.gh })
  }

  /** Runs `bin/project-connect` with `args` on `draft`; a code other than 0 and 1 (or no script) throws. */
  private async script(args: readonly string[], draft: unknown): Promise<{ ok: boolean; output: unknown; issues: DraftIssue[] }> {
    let run: ScriptRun
    try {
      run = await this.deps.connect(args, JSON.stringify(draft))
    } catch (error) {
      throw new Error(`bin/project-connect could not be run: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
    }
    const output = parseJson(run.stdout)
    if (run.code === 0) return { ok: true, output, issues: [] }
    if (run.code === 1) {
      const issues = issueList(output)
      return { ok: false, output, issues: issues.length > 0 ? issues : [{ path: '', kind: 'write', message: scriptFailureDetail(run.stderr) || 'project-connect refused the draft' }] }
    }
    throw new Error(`bin/project-connect ${args.join(' ')} failed with exit code ${String(run.code)}: ${scriptFailureDetail(run.stderr)}`)
  }

  /** Steps 2–4: the choice, the Harness, then the draft Session. */
  async draft(input: DraftInput, onActivity: (text: string) => void): Promise<DraftOutcome> {
    if (this.running.has(input.draftId)) return { status: 'failed', reason: `A draft ${input.draftId} is already being written.`, issues: [] }
    // Registered before the first wait: a Stop ends the draft at whatever step it is.
    const stop = new AbortController()
    this.running.set(input.draftId, { stop })
    try {
      return await this.drafts.run(input.draftId, async () => {
        const outcome = await this.writeDraft(input, stop.signal, onActivity)
        // Whatever failed after a Stop, a script or the Session: the person ended the draft.
        return outcome.status === 'failed' && stop.signal.aborted ? { status: 'stopped' } : outcome
      })
    } finally {
      this.running.delete(input.draftId)
    }
  }

  /** How the draft `draftId` asked for before ends, or ended; null when none is known. Starts nothing (worfy-polish 435). */
  followDraft(draftId: string): Promise<DraftOutcome> | null {
    return this.drafts.follow(draftId)
  }

  private async writeDraft(input: DraftInput, signal: AbortSignal, onActivity: (text: string) => void): Promise<DraftOutcome> {
    const stopped = (): boolean => signal.aborted
    const inspected = await inspectFolder(input.root, this.deps.git)
    if (stopped()) return { status: 'stopped' }
    if (!inspected.ok) return { status: 'refused', reason: inspected.reason }
    const folder = inspected.folder
    if (folder.kind === 'multi-repo' && input.mode === 'full') return { status: 'refused', reason: MULTI_REPO_FULL }

    let blocker: string | null
    try {
      blocker = harnessBlocker(await this.deps.harness())
    } catch (error) {
      blocker = `The Harness could not be checked: ${error instanceof Error ? error.message : String(error)}`
    }
    if (stopped()) return { status: 'stopped' }
    if (blocker !== null) return { status: 'harness', reason: blocker }

    let raw: unknown
    try {
      onActivity('Reading the repositories')
      let facts: unknown
      try {
        const read = await this.script(['--facts', folder.root], null)
        if (!read.ok) return { status: 'failed', reason: `The facts of the folder could not be read: ${describeIssues(read.issues)}`, issues: read.issues }
        facts = read.output
      } catch (error) {
        return { status: 'failed', reason: error instanceof Error ? error.message : String(error), issues: [] }
      }
      if (stopped()) return { status: 'stopped' }
      const cwd = this.deps.runDir()
      mkdirSync(cwd, { recursive: true })
      const answer = await this.deps.oneShot(draftMessage(folder.root, input.mode, facts), {
        cwd,
        readFolders: [folder.root],
        ephemeral: true,
        // The draft runs /worfy:connect-project, a skill of the Harness plugin.
        harness: true,
        readOnlyTools: DRAFT_TOOLS,
        outputSchema: sessionSchema(this.deps.draftSchema()),
        onActivity,
        signal,
      })
      if (stopped()) return { status: 'stopped' }
      raw = answer.structured
    } catch (error) {
      return { status: 'failed', reason: `The draft Session failed: ${error instanceof Error ? error.message : String(error)}`, issues: [] }
    }

    try {
      const shape = await this.script(['--schema-only'], raw)
      if (!shape.ok) return { status: 'failed', reason: `The draft does not match the schema: ${describeIssues(shape.issues)}`, issues: shape.issues }
      const draft = applyChoices(raw as ProfileDraft, { folder, mode: input.mode, workflowFolder: input.workflowFolder })
      const { issues } = await this.script(['--check'], draft)
      return stopped() ? { status: 'stopped' } : { status: 'draft', draft, issues }
    } catch (error) {
      return { status: 'failed', reason: error instanceof Error ? error.message : String(error), issues: [] }
    }
  }

  /** "Stop": ends the draft; false when none runs under `draftId`. */
  stop(draftId: string): boolean {
    const run = this.running.get(draftId)
    if (run === undefined) return false
    run.stop.abort()
    return true
  }

  /** Step 5: the problems of an edited draft; writes nothing. */
  async check(draft: ProfileDraft): Promise<DraftIssue[]> {
    return (await this.script(['--check'], draft)).issues
  }

  /**
   * Step 6: the write through bin/project-connect, then the folder into the list. `keepActive`:
   * the active Project of this Machine stays as it is.
   */
  async write(root: string, draft: ProfileDraft, options: { keepActive?: boolean } = {}): Promise<WriteOutcome> {
    const inspected = await inspectFolder(root, this.deps.git)
    if (!inspected.ok) return { status: 'rejected', reason: inspected.reason }
    const folder = inspected.folder
    if (folder.kind === 'multi-repo' && draft.profile.mode !== 'silent') return { status: 'refused', issues: [{ path: 'profile.mode', kind: 'value', message: MULTI_REPO_FULL }] }

    const written = await this.script([], draft)
    if (!written.ok) return { status: 'refused', issues: written.issues }
    let found: boolean
    try {
      found = await profileKnows(folder, this.deps.profile, await this.deps.gateRegistries())
    } catch (error) {
      return { status: 'rejected', reason: `The profile was written, but the Harness could not be asked about ${folder.root}: ${error instanceof Error ? error.message : String(error)}. The folder was not added.` }
    }
    if (!found) {
      return { status: 'rejected', reason: `The profile was written, but the Harness does not find it from ${folder.root} (bin/profile -C). The folder was not added.` }
    }
    const added = await this.deps.add(folder.root, { keepActive: options.keepActive === true })
    if (added.status === 'rejected') return added
    const qmd = isRecord(written.output) && isRecord(written.output.qmd) ? written.output.qmd : null
    const skipped = qmd !== null && qmd.status === 'skipped' && typeof qmd.reason === 'string' ? `qmd collections were not set up: ${qmd.reason}.` : null
    if (skipped !== null) this.log(`[connect] ${folder.root}: ${skipped}`)
    const notice = [folder.notice, added.notice, skipped].filter((text): text is string => text !== null && text !== '').join(' ')
    return { status: 'added', projectId: added.projectId, notice: notice === '' ? null : notice }
  }
}
