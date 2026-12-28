// Where a Project's workflow lives (worfy-harness ticket 23; ADR-0042, ADR-0045): its mode, its
// Workflow folder, the root of its Tickets and its repositories.
//
// In Full mode the workflow files travel with the repository: the Tickets are in `<root>/.scratch`
// (or the Profile's `tickets.root`), HANDOFF.md and docs/adr in the root. In Silent mode they live
// in the Workflow folder, outside the repository, and a Project may span several repositories (a
// folder above them that is not a repository itself). worfy asks the Harness, as for everything
// about the workflow: `profile -C <root> --json` gives the mode, the Workflow folder and the
// repositories; `ticket root`, run in the root, gives the Tickets root — the same answer
// `epic-status` itself reads its Tickets from.
//
// Two ways of not getting an answer (worfy-harness ticket 37). A folder with no Profile — exit
// code 3, no script, a Harness from before Silent mode — is Full mode with the Project root as the
// Workflow folder, one repository and `<root>/.scratch`, as worfy read every Project before. A
// call that failed — any other exit code (127 when the script finds no node), a timeout, output
// of the wrong shape, a Project folder that is not there (a disk not mounted yet) — leaves the mode unknown: the layout is marked `failed`, and the workflow
// readers show its reason in place of the Tickets instead of guessing where they live
// (src/main/workflow/reader.ts, watch.ts). Either reason is logged once per Project.
//
// Nothing here writes: both scripts run with the Project as cwd and only read.
import { isAbsolute, join, resolve } from 'node:path'
import { harnessScriptEnv, type HarnessScriptEnvSource } from '../harness/script-env'
import { claudeHome } from '../storage/paths'
import type { DocHeadings } from '../../shared/workflow/doc-headings'
import { harnessScriptRunner, HarnessScriptStartError, readResolvedProfile, scriptFailureDetail, type ProfileEnv, type ProfileRunner, type ResolvedRepo } from './profile'

export type ProjectRepo = ResolvedRepo

/** Where the workflow of the Project at `root` lives. */
export interface ProjectLayout {
  /** The Project root the layout was read for. */
  root: string
  mode: 'full' | 'silent'
  /** Root of HANDOFF.md and docs/adr: the Project root in Full mode, the Workflow folder in Silent mode. */
  workflowFolder: string
  /** The folder with `<epic>/spec.md` and `<epic>/issues/`. */
  ticketsRoot: string
  /** The Project's repositories; empty when the Harness did not say. More than one: a Project over several repositories. */
  repos: readonly ProjectRepo[]
  /** The folder above the repositories, when the root is one; else null. */
  workspace: string | null
  /** Why this is the Full-mode fallback or a failed read; null when the Harness answered. */
  reason: string | null
  /**
   * True when the `profile` call failed: where the workflow lives is unknown. The other fields are
   * then the Full-mode values, which the documents and the checks keep using as before; the
   * workflow readers show `reason` and read no Tickets.
   */
  failed: boolean
  /**
   * On a failed layout, true when the failure points at the environment the script ran with (no
   * node on its PATH, or exit code 127 or 126); the watcher then takes the login shell environment
   * again before it asks once more (src/main/workflow/watch.ts). A script that could not be started
   * for another reason is not such a failure.
   */
  environmentFailure?: boolean
  /** The names of the document sections the Profile gives; absent when it gives none (readers take the defaults). */
  headings?: Partial<DocHeadings>
  /** `workflow.finish` of the Profile; absent when it names none. Picks the main branch the workflow is read from (main-ref.ts). */
  finish?: 'pr-green-ci' | 'local-green'
  /** `worktree.base` of the Profile; absent when it names none (main-ref.ts takes `main`). */
  mainBranch?: string
  /** The Profile's file, which the watch of the Project looks at for a change (watch.ts); absent without a Profile. */
  profileFile?: string
}

/** Full mode as worfy read every Project before Silent mode existed. */
export function fullLayout(root: string, reason: string | null = null): ProjectLayout {
  const resolved = resolve(root)
  return { root: resolved, mode: 'full', workflowFolder: resolved, ticketsRoot: join(resolved, '.scratch'), repos: [], workspace: null, reason, failed: false }
}

/** The layout of a Project whose `profile` call failed: `reason` says why (see the top of the file). */
export function failedLayout(root: string, reason: string, environmentFailure = false): ProjectLayout {
  return { ...fullLayout(root, reason), failed: true, environmentFailure }
}

/** The most of a reason the window shows: its first lines, never a whole stack trace. */
const REASON_LINES = 3

/** What a workflow reader shows for a failed layout: the reason, in the words of the window. */
export const layoutFailure = (layout: ProjectLayout): string => {
  const lines = (layout.reason ?? 'no reason given').split(/\r?\n/)
  const reason = lines.length > REASON_LINES ? `${lines.slice(0, REASON_LINES).join('\n')}\n…` : lines.join('\n')
  return `worfy could not ask the Harness where the workflow of this Project lives: ${reason}`
}

export interface ReadLayoutOptions {
  /** The Project root. */
  root: string
  /** Claude Code's home; the scripts are those of the Harness found from it. */
  claudeHome: string
  /**
   * The scripts' environment: the login shell's (src/main/harness/script-env.ts), the one
   * `epic-status` gets (src/main/workflow/reader.ts). There is no default: with worfy's own
   * environment `profile` finds no node when the app was started from Finder.
   */
  env: ProfileEnv
  /** Replaces `bin/profile` in tests. */
  run?: ProfileRunner | undefined
  /** Replaces `bin/ticket` in tests. */
  runTicket?: ProfileRunner | undefined
  /** Where the reason for a fallback goes; console.warn once per Project and reason by default. */
  log?: ((message: string) => void) | undefined
}

/** The last reason logged for each Project root, so a fallback is one line per Project, not one per read. */
const logged = new Map<string, string>()

function logOnce(root: string, message: string): void {
  if (logged.get(root) === message) return
  logged.set(root, message)
  console.warn(message)
}

/** The Tickets root from `ticket root` run in the Project root, or the reason there is none; `gone` when the Project folder went away since `profile` answered. */
async function ticketsRootOf(root: string, run: ProfileRunner): Promise<{ path: string } | { reason: string; gone?: true }> {
  try {
    const result = await run(root, ['root'])
    const path = result.stdout.trim().split('\n').at(-1)?.trim() ?? ''
    const detail = scriptFailureDetail(result.stderr)
    const ending = result.code !== null ? `exit code ${result.code}` : result.signal ? `the signal ${result.signal}` : 'a timeout'
    if (result.code !== 0) return { reason: `ticket root failed with ${ending}${detail ? `: ${detail}` : ''}` }
    if (!isAbsolute(path) || path.includes('\0')) return { reason: `ticket root printed no absolute path: ${JSON.stringify(path.slice(0, 200))}` }
    return { path }
  } catch (error) {
    if (error instanceof HarnessScriptStartError && error.code === 'NO_FOLDER') return { reason: error.message, gone: true }
    return { reason: `ticket root could not be run: ${error instanceof Error ? error.message : String(error)}` }
  }
}

/** Reads where the workflow of the Project at `root` lives; never throws (see the top of the file). */
export async function readProjectLayout(options: ReadLayoutOptions): Promise<ProjectLayout> {
  const root = resolve(options.root)
  const { env } = options
  const log = options.log ?? ((message: string) => logOnce(root, message))
  const read = await readResolvedProfile({ root, claudeHome: options.claudeHome, env, run: options.run, log: () => undefined })
  if (!read.ok && read.miss === 'failed') {
    log(`[workflow] ${root}: the workflow is not read, because ${read.reason}`)
    return failedLayout(root, read.reason, read.environment)
  }
  if (!read.ok) {
    log(`[workflow] ${root}: Full mode, the workflow files in the Project root, because ${read.reason}`)
    return fullLayout(root, read.reason)
  }
  const { mode, workspace, repos, headings, finish, mainBranch, dir } = read.profile
  // Full mode: the workflow files are in the root worfy shows, whatever spelling of it the Harness printed.
  const workflowFolder = mode === 'silent' ? read.profile.workflowFolder : root
  const tickets = await ticketsRootOf(root, options.runTicket ?? harnessScriptRunner(options.claudeHome, env, 'ticket'))
  if ('gone' in tickets) {
    log(`[workflow] ${root}: the workflow is not read, because ${tickets.reason}`)
    return failedLayout(root, tickets.reason)
  }
  if ('reason' in tickets) log(`[workflow] ${root}: the Tickets are read from ${join(workflowFolder, '.scratch')}, because ${tickets.reason}`)
  const ticketsRoot = 'path' in tickets ? tickets.path : join(workflowFolder, '.scratch')
  return {
    root,
    mode,
    workflowFolder,
    ticketsRoot,
    repos,
    workspace,
    reason: null,
    failed: false,
    ...(headings ? { headings } : {}),
    ...(finish ? { finish } : {}),
    ...(mainBranch ? { mainBranch } : {}),
    ...(dir ? { profileFile: join(dir, 'profile.json') } : {}),
  }
}

export interface LayoutCacheOptions {
  claudeHome: () => string
  /** The scripts' environment, asked on every read (src/main/harness/script-env.ts). */
  env: HarnessScriptEnvSource
  /** How long an answer is kept (default 30 s): a changed Profile counts within that time, without a restart. */
  ttlMs?: number
  now?: () => number
}

/**
 * The layouts of the Projects, each read at most once per `ttlMs` and once at a time: the checks
 * poll and the documents ask often, and one `profile` run costs a Node start.
 */
export class LayoutCache {
  private readonly entries = new Map<string, { at: number; layout: Promise<ProjectLayout> }>()

  constructor(private readonly options: LayoutCacheOptions) {}

  get(root: string): Promise<ProjectLayout> {
    const key = resolve(root)
    const now = (this.options.now ?? Date.now)()
    const cached = this.entries.get(key)
    if (cached && now - cached.at < (this.options.ttlMs ?? 30_000)) return cached.layout
    const layout = this.options.env().then((env) => readProjectLayout({ root: key, claudeHome: this.options.claudeHome(), env }))
    this.entries.set(key, { at: now, layout })
    return layout
  }

  /** Drops the answer for `root`: the next get reads the Harness again (a move between Full and Silent mode changed it). */
  forget(root: string): void {
    this.entries.delete(resolve(root))
  }
}

let shared: LayoutCache | undefined

/** The app's one cache, over the Claude home of the running app (WORFY_CLAUDE_HOME or ~/.claude). */
export function projectLayouts(): LayoutCache {
  shared ??= new LayoutCache({ claudeHome: () => claudeHome(), env: harnessScriptEnv })
  return shared
}
