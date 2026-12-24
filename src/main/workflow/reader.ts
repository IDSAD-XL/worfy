// Reads the workflow model of a Project (ADR-0002: worfy reads the workflow, never writes it).
//
// The only reader of the Ticket format is `epic-status --json` of the Harness found on the machine
// (src/main/harness/locate.ts: the plugin's bin/ or `<claude home>/bin`). worfy adds the
// things that script does not carry: the files listed under each Ticket's trail section, the
// Ticket's manual checks and Evidence items of its "done" section (shared/workflow/manual-checks.ts,
// shared/workflow/evidence.ts), the Code stories of each Epic (`story.md`, `stories/*.md`: where each is and the
// version of its text; worfy-code-stories ticket 08) — all under the
// headings the Project's Profile names (shared/workflow/doc-headings.ts) — and the Epic's title (the H1 of spec.md), all read from the Tickets root the Harness
// names (src/main/workflow/folder.ts: `<root>/.scratch` in Full mode, the Workflow folder in Silent
// mode). In Full mode a Ticket claimed in a worktree branch is shown with the branch's status:
// `epic-status --json --ref <branch>` reads that branch. A branch never undoes blocked or done of
// the checkout, and its open is its base's (ADR-0033). In Silent mode the status lives in the
// Workflow folder only (ADR-0042): no branch is read. The model also carries the page of the
// Project's repository, from the `origin` remote of its root (`repoUrl`).
//
// Which commit is read (ADR-0107; worfy-polish ticket 118, main-ref.ts): in Full mode with the Tickets in git, the
// checkout's read is that of the Project's main branch — `epic-status --json --ref <sha>`, and the specs and Tickets
// of that commit from git objects — never the working tree of the folder, which may lag behind or sit on another
// branch. The working tree is read in Silent mode, for a Tickets root outside git, and, with a reason the window
// shows, when the main branch does not resolve.
//
// Nothing here writes: processes are run with the Project as cwd, files are only read.
import { execFile } from 'node:child_process'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import * as nativePath from 'node:path'
import { join, resolve } from 'node:path'
import { accepted, DEFAULT_DOC_HEADINGS, docHeadings, escapeRegExp, OLD_DOC_HEADINGS, sectionHeadings, type DocHeadings } from '../../shared/workflow/doc-headings'
import { codeLines, evidenceItems } from '../../shared/workflow/evidence'
import { manualChecks } from '../../shared/workflow/manual-checks'
import { repoPageUrl } from '../github/remote'
import { versionOf } from '../docs/watch'
import { branchNamesTicket, parseTicketBranch } from '../../shared/workflow/ticket-ref'
import { harnessHomes, locateHarness, notFoundPaths, scriptEnv, type HarnessLocation } from '../harness/locate'
import { runLabelled } from '../perf/watchdog'
import type { HarnessScriptEnv, HarnessScriptEnvSource } from '../harness/script-env'
import { cachedLinks, leadsToRemote, type LinkFs, type PathRules } from '../remote-links'
import { layoutFailure, readProjectLayout, type ProjectLayout } from './folder'
import { refTree, resolveSource, sourceView, type RepoTree, type WorkflowSource } from './main-ref'
import { harnessScriptCommand, HarnessScriptStartError, NODE_NOT_FOUND, PROJECT_FOLDER_NOT_FOUND, type HarnessScriptCommand } from './profile'
import {
  epicStatusSchema,
  repoFactsOf,
  ticketKey,
  type BranchError,
  type EpicStatusSnapshot,
  type StoryEntry,
  type Ticket,
  type WorkflowError,
  type WorkflowModel,
} from '../../shared/workflow/types'

/** What one ref of a run with several said: its snapshot, or why it could not be read. */
export type RefAnswer = { ok: true; snapshot: EpicStatusSnapshot } | { ok: false; error: unknown }

/** Runs `epic-status --json`, or `--json --ref <ref>`, in `cwd` and resolves its stdout. */
export interface EpicStatusRunner {
  (cwd: string, ref: string | null): Promise<string>
  /**
   * Reads all of `refs` in one run, `--json --ref <ref> --ref <ref>…` (worfy-perf ticket 07): one answer per ref, in
   * order. Null when the script reads one ref a run (a Harness from before that ticket prints the last ref's object
   * alone): the caller then reads them one by one. A runner without it reads one ref a run.
   */
  refs?: (cwd: string, refs: readonly string[]) => Promise<RefAnswer[] | null>
}

export interface ReaderOptions {
  /** The Project's repository root. */
  root: string
  /** Claude Code's home; the script is that of the Harness found from it (epicStatusPath). */
  claudeHome: string
  /**
   * The environment `epic-status`, `profile` and `ticket` run with: the login shell's
   * (src/main/harness/script-env.ts), never worfy's own, whose PATH from Finder has no node.
   */
  env: HarnessScriptEnvSource
  /** How many branch snapshots run at once (default 4). */
  concurrency?: number
  /** Where the workflow lives; read from the Harness (src/main/workflow/folder.ts) when absent. */
  layout?: ProjectLayout
  /** Runs git for the list of worktrees (ticketWorktrees); tests replace it. */
  git?: GitRunner
  /**
   * What a `git worktree list` that failed twice in a row, or once by a timeout, makes of the read (audit finding 203). `hold`, the
   * default: the open Tickets are held as unread (unlistedBranches). `error`: the model's error, with no Tickets —
   * for a read whose answer decides at once and that nothing asks again by itself (Autopilot, src/main/ipc/autopilot.ts):
   * held Tickets would read there as a Wave still in work or as no ready Wave.
   */
  listFailure?: 'hold' | 'error'
}

/** Runs git in `cwd` with `args` and answers its stdout. */
export type GitRunner = (cwd: string, args: string[]) => Promise<string>

/** A worktree as `git worktree list` gives it (listWorktrees). */
export interface WorktreeEntry {
  path: string
  head: string
  /** The branch checked out there; null when HEAD is detached. */
  branch: string | null
}

/** A worktree whose branch names a Ticket. */
export interface TicketWorktree {
  path: string
  branch: string
  head: string
}

/** The Status line and the header facts beside it: a branch's status of its Ticket carries all of them. */
type StatusFacts = Pick<Ticket, 'state' | 'statusRaw' | 'statusAt' | 'statusError' | 'blockedReason' | 'waits' | 'question' | 'options' | 'action' | 'pr' | 'donePending'>
const statusFacts = (t: StatusFacts): StatusFacts => ({
  state: t.state,
  statusRaw: t.statusRaw,
  statusAt: t.statusAt ?? null,
  statusError: t.statusError ?? null,
  blockedReason: t.blockedReason ?? null,
  waits: t.waits ?? null,
  // A branch that blocks its Ticket on the owner carries what it asks too; none from an older Harness.
  question: t.question ?? null,
  options: t.options ?? [],
  action: t.action ?? null,
  pr: t.pr ?? null,
  donePending: t.donePending ?? null,
})

/** What one branch said about its own Ticket, kept between reads keyed by branch name. */
export interface BranchSnapshot {
  head: string
  /** After a failed read: what the last read that worked said, or null. */
  ticket: (Pick<Ticket, 'epic' | 'num'> & StatusFacts) | null
  error: string | null
  /** Set with `error`: when the branch is read again, and how many reads in a row have failed. */
  retry: { at: number; failures: number } | null
}
export type BranchCache = Map<string, BranchSnapshot>

/**
 * How long a branch whose read failed waits before it is read again, one wait per failure in a
 * row with the last repeated: a passing failure (a timeout under load) clears soon, and a branch
 * that always fails runs `epic-status` once in 5 minutes, not on every read.
 */
export const BRANCH_RETRY_MS: readonly number[] = [30_000, 60_000, 120_000, 300_000]

/** The clock and the waits of `readBranches`; tests replace them. */
export interface BranchReadOptions {
  /** How many branch snapshots run at once (default 4). */
  concurrency?: number
  now?: () => number
  retryMs?: readonly number[]
}

/** The checkout's read before branch statuses are laid over it. */
export type CheckoutModel = Omit<WorkflowModel, 'branchErrors'>

class EpicStatusError extends Error {
  constructor(readonly workflowError: WorkflowError) {
    super(workflowError.message)
  }
}

const MAX_OUTPUT = 64 * 1024 * 1024
const TIMEOUT_MS = 60_000

/**
 * The `epic-status` of the Harness found on the machine (src/main/harness/locate.ts): the plugin's
 * in <harnessHome>/plugin/bin, or the old one in <claudeHome>/bin. The Harness home is
 * WORFY_HARNESS_HOME or <claudeHome>/worfy-harness.
 */
export const epicStatusPath = (claudeHome: string): string => join(locateHarness(harnessHomes(claudeHome)).binDir, 'epic-status')

/**
 * The default runner: the real script as a child process, with a timeout and a size cap. The
 * Harness is looked for on every run, so a machine that switches to the plugin is read without a
 * restart; the plugin's script gets HARNESS_HOME.
 *
 * `env` is asked on every run and is the login shell environment in the app
 * (src/main/harness/script-env.ts). The script is run by the node on that environment's PATH, never
 * by its `#!` line (ADR-0055 item 2): worfy's own PATH from Finder has no node, and Windows reads no
 * `#!` line. Both the first run and the retry run below take the environment asked here, once per call.
 */
export function epicStatusRunner(claudeHome: string, env: HarnessScriptEnvSource): EpicStatusRunner {
  const run = async (cwd: string, refs: readonly string[]): Promise<string> => {
    const base = await env()
    const harness = locateHarness(harnessHomes(claudeHome))
    try {
      return await runEpicStatus(harness, base, cwd, refs)
    } catch (error) {
      // The Harness changed under the run — the move (ticket 14) took the old scripts away while
      // they ran: one more run, with the Harness found now, instead of an error that would stay
      // on the canvas until the next change in the Project.
      const now = locateHarness(harnessHomes(claudeHome))
      if (now.kind === harness.kind && now.binDir === harness.binDir) throw error
      return runEpicStatus(now, base, cwd, refs)
    }
  }
  return Object.assign((cwd: string, ref: string | null) => run(cwd, ref === null ? [] : [ref]), {
    refs: async (cwd: string, refs: readonly string[]) => refAnswers(refs, await run(cwd, refs)),
  })
}

/**
 * The label of a block of the main thread in the parse and check of epic-status's answer (worfy-polish ticket 226): up to
 * 64 MiB of JSON and a zod check of every Ticket after each batch of the watcher, on the main thread.
 */
export const PARSE_LABEL = 'epic-status.parse'

/**
 * The answers of a run with several refs: `{"refs":[…]}`, per ref the object one `--ref` prints or `{"ref","error"}`
 * (harness/bin/epic-status). Null for anything without that list: an older script that read one of the refs.
 */
function refAnswers(refs: readonly string[], stdout: string): RefAnswer[] | null {
  return runLabelled(PARSE_LABEL, () => refAnswersOf(refs, stdout))
}

function refAnswersOf(refs: readonly string[], stdout: string): RefAnswer[] | null {
  let json: unknown
  try {
    json = JSON.parse(stdout)
  } catch {
    throw new EpicStatusError({ code: 'invalid-output', message: 'epic-status --json printed something that is not JSON' })
  }
  const list = typeof json === 'object' && json !== null ? (json as { refs?: unknown }).refs : undefined
  if (!Array.isArray(list) || list.length !== refs.length) return null
  return list.map((entry: unknown, n): RefAnswer => {
    const error = typeof entry === 'object' && entry !== null ? (entry as { error?: unknown }).error : undefined
    if (typeof error === 'string') return { ok: false, error: new EpicStatusError({ code: 'failed', message: `epic-status failed for ${refs[n]}: ${error}` }) }
    try {
      return { ok: true, snapshot: snapshotOf(entry) }
    } catch (failure) {
      return { ok: false, error: failure }
    }
  })
}

/**
 * One run of `epic-status` of `harness` with the environment `base`; the plugin's gets HARNESS_HOME
 * on top. The script runs as `node <script>`, node from the PATH of that environment, or by itself
 * when it is an older Harness's bash script on macOS or Linux (harnessScriptCommand). A missing
 * script is `not-found` naming where it was looked for, a missing node is `not-found` saying so, an
 * older Harness's script on Windows is `failed` saying to update it; none of them starts a process.
 */
async function runEpicStatus(harness: HarnessLocation, base: HarnessScriptEnv, cwd: string, refs: readonly string[]): Promise<string> {
  const script = join(harness.binDir, 'epic-status')
  const where = harness.kind === 'none' ? notFoundPaths(harness, 'epic-status') : script
  const env = scriptEnv(harness, base)
  const args = ['--json', ...refs.flatMap((ref) => ['--ref', ref])]
  let command: HarnessScriptCommand
  try {
    command = await harnessScriptCommand(script, args, env)
  } catch (error) {
    const code = error instanceof HarnessScriptStartError ? error.code : 'ENOENT'
    if (code === 'NOT_NODE') throw new EpicStatusError({ code: 'failed', message: (error as Error).message })
    const message = code === 'NODE_NOT_FOUND' ? `${NODE_NOT_FOUND}: epic-status is not run (${script})` : `epic-status not found: ${where}`
    throw new EpicStatusError({ code: 'not-found', message })
  }
  return new Promise((resolvePromise, reject) => {
    execFile(command.file, command.args, { cwd, env, maxBuffer: MAX_OUTPUT, timeout: TIMEOUT_MS, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (!error) return resolvePromise(stdout)
      const code = (error as NodeJS.ErrnoException).code
      // Not started after all: node went away between the look and the start, the folder `cwd` did,
      // or an older Harness's script has no execute bit.
      if (code === 'ENOENT' || code === 'EACCES') {
        return reject(new EpicStatusError({ code: 'not-found', message: `epic-status could not be started: ${error.message}` }))
      }
      const detail = stderr.trim() || error.message
      reject(new EpicStatusError({ code: 'failed', message: `epic-status failed${refs.length > 0 ? ` for ${refs.join(', ')}` : ''}: ${detail}` }))
    })
  })
}

/** Parses the script's stdout with the schema; anything else is an `invalid-output` error. */
export function parseEpicStatus(stdout: string): EpicStatusSnapshot {
  return runLabelled(PARSE_LABEL, () => {
    let json: unknown
    try {
      json = JSON.parse(stdout)
    } catch {
      throw new EpicStatusError({ code: 'invalid-output', message: 'epic-status --json printed something that is not JSON' })
    }
    return snapshotOf(json)
  })
}

/** Checks one ref's object with the schema; anything else is an `invalid-output` error. */
function snapshotOf(json: unknown): EpicStatusSnapshot {
  const parsed = epicStatusSchema.safeParse(json)
  if (!parsed.success) {
    throw new EpicStatusError({ code: 'invalid-output', message: `epic-status --json does not match the expected shape: ${parsed.error.issues[0]?.message ?? ''}` })
  }
  return parsed.data
}

const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+/
/** The line suffix of a path in the trail section: `:12`, `:12-20`, `:12,30-31`; the hyphen may be a dash. */
const LINE_SUFFIX = /:\d+(?:[-–—]\d+)?(?:,\d+(?:[-–—]\d+)?)*$/

// shortcut: accepts the old Russian token, remove once harness/lib/input-words.json (trailReadOnly) no longer lists it.
// A copy of the words of that file (test/unit/waves.test.ts compares them): this module imports no JSON (see storyEntry).
const OTHER_READ_ONLY_WORDS = ['Только читать', 'Только чтение', 'Только для чтения']
/** A read-only item of the trail section: a list item that starts with these words, maybe in bold, then anything up to a colon. */
const READ_ONLY_ITEM = new RegExp(`^\\s*(?:[-*+]|\\d+[.)])\\s+(?:\\*\\*|__)?(?:Read[ -]only|${OTHER_READ_ONLY_WORDS.map(escapeRegExp).join('|')})(?![\\p{L}\\p{N}])[^:]*:`, 'iu')

const indentOf = (line: string): number => /^\s*/.exec(line)![0].length

/**
 * The trail section of a Ticket (`heading`, `tickets.trail_section` of the Profile): the files its list items name in
 * backticks, in order, by the rules of harness/bin/TICKETS.md ("Trail"). A line suffix is dropped; a span with a space,
 * or with neither `/` nor `.`, names no file; the paths of a read-only item and of its nested items do not count, nor
 * does anything in a code block. `listed` is false when the Ticket has no such section.
 */
export function codeSection(markdown: string, heading: string = DEFAULT_DOC_HEADINGS.trailSection): { listed: boolean; files: string[] } {
  const trail = sectionHeadings(accepted(heading, OLD_DOC_HEADINGS.trailSection))
  const isCode = codeLines()
  let inSection = false
  let listed = false
  let readOnly: number | null = null // the indentation of the read-only item the line is in
  const files: string[] = []
  for (const raw of markdown.split('\n')) {
    const line = raw.replace(/\r$/, '')
    if (isCode(line)) continue
    const at = trail.at(line)
    if (at !== null) {
      inSection = at
      if (inSection) listed = true
      readOnly = null
      continue
    }
    if (!inSection) continue
    if (readOnly !== null && (line.trim() === '' || indentOf(line) > readOnly)) continue
    readOnly = READ_ONLY_ITEM.test(line) ? indentOf(line) : null
    if (readOnly !== null || !LIST_ITEM.test(line)) continue
    for (const match of line.matchAll(/`([^`]+)`/g)) {
      const file = match[1]!.trim().replace(LINE_SUFFIX, '')
      if (/[/.]/.test(file) && !/\s/.test(file) && !files.includes(file)) files.push(file)
    }
  }
  return { listed, files }
}

/**
 * The H1 of a markdown file, or null: the first line outside ``` and ~~~ fences that is `#`, spaces or tabs, and text,
 * with the trailing spaces and tabs dropped; a byte order mark at the start does not count. It is the rule of the Ticket
 * title in the Harness's epic-status (harness/bin/TICKETS.md, "Header"): both readers are tested on the cases of
 * harness/bin/tests/fixtures/ticket-title.
 */
export function firstHeading(markdown: string): string | null {
  // The run of ` or ~ that opened the code block we are in; '' outside code. A fence closes only with a line of the same
  // character, at least as long, and nothing after it: a ~~~ line inside a ``` block is text of the block. The same rule
  // as harness/lib/code-fence.cjs, which the Harness's ticket and epic-status share.
  let fence = ''
  for (const line of markdown.replace(/^\uFEFF/u, '').split(/\r?\n/u)) {
    const f = /^[ \t]*(`{3,}|~{3,})(.*)$/u.exec(line)
    if (fence !== '') {
      if (f && f[1]![0] === fence[0] && f[1]!.length >= fence.length && /^[ \t]*$/u.test(f[2]!)) fence = ''
    } else if (f) fence = f[1]!
    else {
      const match = /^#[ \t]+([^ \t].*?)[ \t]*$/u.exec(line)
      if (match) return match[1]!
    }
  }
  return null
}

/** `NN-slug.md` → the key epic-status gives the Ticket: its number and slug (same rules as the script). */
export function issueKey(file: string): string | null {
  if (!file.endsWith('.md')) return null
  const dash = file.indexOf('-')
  const prefix = dash === -1 ? file.slice(0, -3) : file.slice(0, dash)
  if (!/^\d+$/.test(prefix)) return null
  const slug = dash === -1 ? prefix : file.slice(dash + 1, -3)
  return `${Number(prefix)}:${slug}`
}

const readText = (path: string): Promise<string | null> => readFile(path, 'utf8').catch(() => null)

/** What is asked of the file system for the Tickets; both calls follow links. */
export interface TicketFs {
  /** The text of a file, or null when it cannot be read. */
  readText: (path: string) => Promise<string | null>
  /** The names in a folder. */
  readdir: (dir: string) => Promise<string[]>
  /** The real path of the Project root. A stand-in that has none leaves it out. */
  realpath?: (path: string) => Promise<string>
  /** When a file was last written, in ms; null when it cannot be read. A stand-in that has none leaves it out, and the Epics then carry no `specAt`. */
  mtime?: (path: string) => Promise<number | null>
  /** The mtime (ms) and size of a file; null when it cannot be read. A stand-in that has none leaves it out, and every Ticket is then read and parsed on each read. */
  stat?: (path: string) => Promise<FileStamp | null>
}

/** What says a file is unchanged since it was parsed: its mtime in ms and its size in bytes. */
export interface FileStamp {
  mtimeMs: number
  size: number
}

const mtime = (path: string): Promise<number | null> => stat(path).then((s) => s.mtime.getTime(), () => null)
const stamp = (path: string): Promise<FileStamp | null> => stat(path).then((s) => ({ mtimeMs: s.mtimeMs, size: s.size }), () => null)

const nodeFs: TicketFs = { readText, readdir: (dir) => readdir(dir), realpath: (path) => realpath(path), mtime, stat: stamp }

/** What worfy takes from the text of a Ticket file (enrichSnapshot). */
interface TicketFacts {
  files: string[]
  filesListed: boolean
  manualChecks: Ticket['manualChecks']
  evidence: Ticket['evidence']
  version: string
}

const ticketFacts = (markdown: string, headings: DocHeadings): TicketFacts => {
  const section = codeSection(markdown, headings.trailSection)
  // From the same text as the manual checks: the file is read once.
  return { files: section.files, filesListed: section.listed, manualChecks: manualChecks(markdown, headings), evidence: evidenceItems(markdown, headings), version: versionOf(markdown) }
}

/**
 * The parse of each Ticket file read from a folder, kept by its path, mtime and size (worfy-perf ticket 07): a change
 * of one Ticket of a Project reads and parses that one file again, the others come from here. Each read of a Tickets
 * root keeps only the files it saw, so a deleted Ticket leaves with that read; a change of the Profile's headings
 * drops the root's files. A Ticket whose file cannot be read for a moment keeps the parse of its last good read
 * (audit-2026-12-21 ticket 13): without files it would clash with no other Ticket. The Tickets read from git objects of the main branch (ADR-0107) are not kept: a working-tree
 * edit does not read them again at all.
 */
export class TicketCache {
  private readonly roots = new Map<string, { headings: string; files: Map<string, FileStamp & { facts: TicketFacts }> }>()

  /** The Ticket files kept under `root`, by path: the stamp each had when it was read, and its parse. */
  kept(root: string, headings: string): ReadonlyMap<string, FileStamp & { facts: TicketFacts }> {
    const kept = this.roots.get(root)
    return kept?.headings === headings ? kept.files : new Map()
  }

  /** What one read of `root` saw: it replaces what was kept for the root. */
  keep(root: string, headings: string, files: Map<string, FileStamp & { facts: TicketFacts }>): void {
    this.roots.set(root, { headings, files })
  }
}

/** The cache of the reads of the app: one per process, shared by the watch of the window, the Stages and the Canvas tools. */
const sharedTickets = new TicketCache()

export interface EnrichOptions {
  /** The path rules of the platform; path.win32 in tests on any system. */
  paths?: PathRules
  /** lstat and readlink for the links on the way to a file (remote-links.ts); replaced in tests. */
  links?: LinkFs
  /** The calls that follow links; replaced in tests. */
  fs?: TicketFs
  /** The section names the Project's Profile gives (ProjectLayout.headings); the defaults for the rest. */
  headings?: Partial<DocHeadings>
  /**
   * The files of the main branch under the Tickets root (main-ref.ts, ADR-0107): the specs and the Tickets are read
   * from there, not from the disk. Only the time of a spec still comes from the disk, when the file is there; else
   * the time of the commit.
   */
  tree?: RepoTree
  /** Where the parse of the Ticket files is kept between reads (TicketCache): the app's own when left out; null keeps none. */
  cache?: TicketCache | null
}

/** The files `epic-status` reads under a Tickets root, `/` between the parts: `<epic>/spec.md` and `<epic>/issues/*.md`. */
const isTicketsFile = (rel: string): boolean => {
  const parts = rel.split('/')
  return (parts.length === 2 && parts[1] === 'spec.md') || (parts.length === 3 && parts[1] === 'issues' && parts[2]!.endsWith('.md'))
}

/** The Epic's own story and the folder of its PR stories (harness/bin/TICKETS.md, "Code story"). */
export const EPIC_STORY_FILE = 'story.md'
export const STORIES_DIR = 'stories'

/** A Code story of an Epic under a Tickets root, `/` between the parts: `<epic>/story.md` and `<epic>/stories/*.md`. */
const isStoryFile = (rel: string): boolean => {
  const parts = rel.split('/')
  return (parts.length === 2 && parts[1] === EPIC_STORY_FILE) || (parts.length === 3 && parts[1] === STORIES_DIR && parts[2]!.endsWith('.md'))
}

/** The Ticket a PR story is of, by its file name `NN-<slug>.md`: the number, two digits at least; null for a name without a number. */
export function storyTicket(file: string): string | null {
  const match = /^(\d+)-.*\.md$/u.exec(file)
  return match ? match[1]!.padStart(2, '0') : null
}

/**
 * What the model says of a story file: where it is and its version. The story is parsed when it is opened
 * (stories.read, src/main/ipc/stories.ts), not here: the parser's labels come from a JSON module, and this file is loaded
 * by test/e2e/epic-frame.spec.ts under Playwright, whose loader refuses a JSON import without an import attribute.
 */
const storyEntry = (kind: StoryEntry['kind'], path: string, ticket: string | null, markdown: string): StoryEntry => ({ kind, path, ticket, version: versionOf(markdown) })

/** `path` under `ticketsRoot` with `/` between the parts. */
const relUnder = (ticketsRoot: string, path: string, paths: PathRules): string => paths.relative(ticketsRoot, path).split(paths.sep).join('/')

/**
 * Adds the trail section files, the manual checks, the Epic titles, the times of their specs and their Code stories to a snapshot of the
 * checkout, read from `ticketsRoot` (the folder with `<epic>/spec.md`, `<epic>/issues/`, `<epic>/story.md` and `<epic>/stories/`).
 *
 * On Windows readFile and readdir through a link to `\\host\share\…` make the system contact
 * that host with the user's credentials, and a checked-out repository can carry such a link. So
 * the links on the way to each file and folder are read first (remote-links.ts; worfy-windows
 * ticket 19): one that leads there, or cannot be checked, is taken as a file that cannot be read
 * or a folder with nothing in it. The Project root — as written and as its real path — and the
 * Tickets root are the places these paths may go, also when they lie on a share themselves: a
 * link from the Tickets into another folder of the same Project is read as before, and so is a
 * Project whose root is itself a link to a share of the user (worfy-windows ticket 20; readDocs
 * of src/main/docs/watch.ts does the same).
 */
export async function enrichSnapshot(
  root: string,
  snapshot: EpicStatusSnapshot,
  ticketsRoot: string = join(root, '.scratch'),
  options: EnrichOptions = {},
): Promise<CheckoutModel> {
  const scratch = ticketsRoot
  const paths = options.paths ?? nativePath
  const fs = options.fs ?? nodeFs
  // The root is the folder the user opened: its real path is asked for as readDocs asks.
  const real = fs.realpath === undefined ? null : await fs.realpath(root).catch(() => null)
  const allowed = real === null ? [root, scratch] : [root, scratch, real]
  // The walks of this read share their folders: each path is looked at once, and only in this read.
  const links = cachedLinks(options.links)
  const away = (path: string): Promise<boolean> => leadsToRemote(path, allowed, { paths, links })
  const tree = options.tree
  // From the main branch: every spec and Ticket file in one `git cat-file --batch`, read before the walk below.
  const committed =
    tree === undefined
      ? null
      : await (async () => {
          const files: string[] = []
          for (const epic of await tree.names('')) {
            files.push(`${epic}/spec.md`, ...(await tree.names(`${epic}/issues`)).map((name) => `${epic}/issues/${name}`))
            files.push(`${epic}/${EPIC_STORY_FILE}`, ...(await tree.names(`${epic}/${STORIES_DIR}`)).map((name) => `${epic}/${STORIES_DIR}/${name}`))
          }
          return tree.texts(files.filter((file) => isTicketsFile(file) || isStoryFile(file)))
        })()
  const read = async (path: string): Promise<string | null> => {
    if (committed !== null) return committed.get(relUnder(scratch, path, paths)) ?? null
    return (await away(path)) ? null : fs.readText(path)
  }
  /** The names in a folder; `known` are the names to go by when it cannot be read. */
  const list = async (dir: string, known: string[] = []): Promise<string[]> => {
    if (tree !== undefined) return tree.names(relUnder(scratch, dir, paths))
    return (await away(dir)) ? [] : fs.readdir(dir).catch(() => known)
  }
  const headings = docHeadings(options.headings)

  // The Code stories of an Epic (worfy-code-stories ticket 08): epic-status does not read them, worfy does, from the same
  // place as the specs and Tickets — the main branch, or the folder.
  const storiesOf = async (epic: string): Promise<StoryEntry[]> => {
    const entries: StoryEntry[] = []
    const own = await read(paths.join(scratch, epic, EPIC_STORY_FILE))
    if (own !== null) entries.push(storyEntry('epic', `${epic}/${EPIC_STORY_FILE}`, null, own))
    const files = (await list(paths.join(scratch, epic, STORIES_DIR))).filter((name) => name.endsWith('.md')).sort()
    for (const file of files) {
      const markdown = await read(paths.join(scratch, epic, STORIES_DIR, file))
      if (markdown !== null) entries.push(storyEntry('pr', `${epic}/${STORIES_DIR}/${file}`, storyTicket(file), markdown))
    }
    return entries
  }

  // Read from the main branch, a spec's time is when the main branch got it: nothing of the folder's disk is read.
  const specsAdded = tree === undefined || fs.mtime === undefined ? null : await tree.addedAt('*/spec.md')
  const epics = await Promise.all(
    snapshot.epics.map(async (epic) => {
      const specPath = paths.join(scratch, epic.epic, 'spec.md')
      const spec = epic.hasSpec ? await read(specPath) : null
      const title = spec === null ? null : firstHeading(spec)
      const found = await storiesOf(epic.epic)
      const stories = found.length === 0 ? {} : { stories: found }
      if (fs.mtime === undefined) return { ...epic, title, ...stories }
      // The time the spec was added, for an Epic none of whose Tickets has changed status yet (the sidebar's order,
      // worfy-polish ticket 98). From the main branch: the commit that added spec.md (one `git log` for all of them),
      // else the time of the commit read. From the folder, read only after the spec itself was, so a link away from
      // the Project never gets a stat.
      // shortcut: from the folder, the mtime, not the spec's first commit — a checkout or an edit of spec.md makes it
      // newer, so such an Epic shows as recent, never hides; redo when Epics with no status change must keep their age
      // across clones.
      const at =
        spec === null ? null : tree !== undefined ? (specsAdded?.get(`${epic.epic}/spec.md`) ?? tree.committedAt) : (await away(specPath)) ? null : await fs.mtime(specPath)
      return { ...epic, title, specAt: at === null ? null : new Date(at).toISOString(), ...stories }
    }),
  )

  // From a folder, each Ticket file's parse is kept by its stamp (TicketCache); from the main branch, none is.
  const cache = tree === undefined && fs.stat !== undefined ? (options.cache === undefined ? sharedTickets : options.cache) : null
  const headingsKey = JSON.stringify(headings)
  const kept = cache?.kept(scratch, headingsKey) ?? new Map<string, FileStamp & { facts: TicketFacts }>()
  const seen = new Map<string, FileStamp & { facts: TicketFacts }>()

  const issueFiles = new Map<string, Map<string, string>>()
  for (const name of new Set(snapshot.tickets.map((ticket) => ticket.epic))) {
    const dir = paths.join(scratch, name, 'issues')
    const known = [...kept.keys()].filter((path) => paths.dirname(path) === dir).map((path) => paths.relative(dir, path))
    const entries = await list(dir, known)
    const byKey = new Map<string, string>()
    for (const entry of entries) {
      const key = issueKey(entry)
      if (key) byKey.set(key, paths.join(dir, entry))
    }
    issueFiles.set(name, byKey)
  }

  const factsOf = async (path: string): Promise<TicketFacts | null> => {
    if (cache === null || fs.stat === undefined) {
      const markdown = await read(path)
      return markdown === null ? null : ticketFacts(markdown, headings)
    }
    // The link check comes first, as for a read: a stat through a link to a share would contact that host.
    if (await away(path)) return null
    const now = await fs.stat(path)
    const last = kept.get(path)
    const unchanged = last !== undefined && now !== null && last.mtimeMs === now.mtimeMs && last.size === now.size
    const markdown = unchanged ? null : await fs.readText(path)
    if (markdown === null) {
      // Unchanged, or not readable now: the facts of the last good read stay, under the stamp of that read.
      if (last !== undefined) seen.set(path, last)
      return last?.facts ?? null
    }
    const facts = ticketFacts(markdown, headings)
    // Stamped before the read: a write between the two leaves an older stamp, and the next read parses the file again.
    // Without a stamp the facts are kept too, for a read that fails; NaN equals no mtime, so the file is read again.
    seen.set(path, { ...(now ?? { mtimeMs: NaN, size: 0 }), facts })
    return facts
  }

  const tickets = await Promise.all(
    snapshot.tickets.map(async (ticket): Promise<Ticket> => {
      const path = issueFiles.get(ticket.epic)?.get(`${ticket.num}:${ticket.slug}`)
      const facts = path ? await factsOf(path) : null
      if (facts === null) return { ...ticket, files: [], filesListed: false, fromBranch: null, manualChecks: [], evidence: [] }
      // The version makes an edit of the text alone a change of the Ticket, so the focused Ticket reads it again.
      return { ...ticket, files: facts.files, filesListed: facts.filesListed, fromBranch: null, manualChecks: facts.manualChecks, evidence: facts.evidence, version: facts.version }
    }),
  )
  cache?.keep(scratch, headingsKey, seen)

  return { root, epics, tickets, error: null }
}

const errorOf = (error: unknown): WorkflowError =>
  error instanceof EpicStatusError ? error.workflowError : { code: 'failed', message: error instanceof Error ? error.message : String(error) }

/**
 * The model of a Project whose layout could not be read (`layout.failed`): empty, with the reason,
 * as for a failed `epic-status` — the window shows the text and no "No epics yet" panel.
 */
export function failedCheckout(root: string, layout: ProjectLayout): CheckoutModel {
  return { root, epics: [], tickets: [], error: { code: 'failed', message: layoutFailure(layout) } }
}

/**
 * Reads the Project's checkout. A missing or broken script gives an empty model with the reason.
 * `headings` are those of the Project's layout; without them the defaults are read. `source` says where from
 * (main-ref.ts, ADR-0107): the commit of the main branch — `epic-status --json --ref <sha>` and the files of that
 * commit — or the working tree; the working tree when it is left out. The model carries the source's view
 * (sourceView) when there is one to show.
 */
export async function readCheckout(
  root: string,
  run: EpicStatusRunner,
  ticketsRoot?: string,
  headings?: Partial<DocHeadings>,
  source?: WorkflowSource,
): Promise<CheckoutModel> {
  const isDir = await stat(root).then((s) => s.isDirectory()).catch(() => false)
  if (!isDir) return { root, epics: [], tickets: [], error: { code: 'failed', message: `${PROJECT_FOLDER_NOT_FOUND}: ${root}` } }
  const view = source === undefined ? null : sourceView(source)
  const shown = view === null ? {} : { source: view }
  try {
    const ref = source?.kind === 'ref' ? source : null
    const [stdout, repoUrl] = await Promise.all([run(root, ref === null ? null : ref.sha), repoUrlOf(root)])
    const tree = ref === null ? undefined : refTree(ref, ref.ticketsRel)
    const options: EnrichOptions = { ...(headings ? { headings } : {}), ...(tree ? { tree } : {}) }
    return { ...(await enrichSnapshot(root, parseEpicStatus(stdout), ticketsRoot, options)), repoUrl, ...shown }
  } catch (error) {
    return { root, epics: [], tickets: [], error: errorOf(error), ...shown }
  }
}

/** How long the `origin` of a Project root is taken as read: the watcher reads the checkout on every save. */
export const REPO_URL_TTL_MS = 5 * 60_000
const repoUrls = new Map<string, { at: number; url: Promise<string | null> }>()

/**
 * The page of the repository of a Project root: `git remote get-url origin` there through `repoPageUrl`, as the
 * Run history reads it (src/main/flight-recorder/service.ts); null without git, outside a repository, without
 * `origin`, or for an `origin` that is no repository page (a folder). One run of git per root and REPO_URL_TTL_MS:
 * a save of a Ticket file costs no more processes than before, and the first read after that time asks again.
 */
export function repoUrlOf(root: string, now: number = Date.now()): Promise<string | null> {
  const cached = repoUrls.get(root)
  if (cached !== undefined && now - cached.at < REPO_URL_TTL_MS) return cached.url
  const url = git(root, ['remote', 'get-url', 'origin']).then(
    (stdout) => repoPageUrl(stdout.trim()),
    () => null,
  )
  repoUrls.set(root, { at: now, url })
  return url
}

function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    execFile('git', args, { cwd, encoding: 'utf8', maxBuffer: MAX_OUTPUT, timeout: TIMEOUT_MS }, (error, stdout) =>
      error ? reject(error) : resolvePromise(stdout),
    )
  })
}

/**
 * The worktrees of the Project (`git worktree list --porcelain`), whatever is checked out in them; `branch` is null where
 * HEAD is detached. The first entry is the checkout itself, listed only with `withMain`. Outside git the list is empty.
 * Rejects when the list fails in a repository (a git error), and on a timeout anywhere: no worktrees is not what git
 * said. `run` runs git; tests replace it. Changes finds a Ticket's worktree in it by itself, one in the middle of a
 * rebase too (src/main/changes/subjects.ts); the workflow reads through ticketWorktrees.
 */
export async function listWorktrees(root: string, run: GitRunner = git, withMain = false): Promise<WorktreeEntry[]> {
  let output: string
  try {
    output = await run(root, ['worktree', 'list', '--porcelain'])
  } catch (error) {
    // A list that ran out of time is not asked about further: one more git run could hang as long (TIMEOUT_MS).
    if (!gitTimedOut(error) && (await outsideGit(root, run))) return []
    throw error
  }
  const result: WorktreeEntry[] = []
  const blocks = output.split(/\n\n+/).filter((block) => block.trim())
  for (const block of withMain ? blocks : blocks.slice(1)) {
    const field = (name: string) => block.split('\n').find((line) => line.startsWith(`${name} `))?.slice(name.length + 1)
    const path = field('worktree')
    const head = field('HEAD')
    if (!path || !head) continue
    result.push({ path, head, branch: field('branch')?.replace(/^refs\/heads\//, '') || null })
  }
  return result
}

/**
 * Worktrees of the Project whose branch names a Ticket, `<epic>/<NN>` (listWorktrees). The
 * first entry is the checkout itself and is skipped: its state is the checkout's read. Outside
 * git the list is empty. Rejects when the list fails in a repository, and on a timeout anywhere:
 * a Ticket claimed in a worktree would read as open (readBranches with a WorktreeListError).
 *
 * `withMain`: the checkout itself is listed too, when its branch names a Ticket. So it is when the workflow is read
 * from the main branch (ADR-0107): the checkout's read is then main's, not the folder's, and a Ticket claimed on the
 * folder's own branch (`parallel: single` works there) would otherwise read as open.
 */
export async function ticketWorktrees(root: string, run: GitRunner = git, withMain = false): Promise<TicketWorktree[]> {
  const listed = await listWorktrees(root, run, withMain)
  return listed.flatMap(({ path, branch, head }) => (branch !== null && parseTicketBranch(branch) !== null ? [{ path, branch, head }] : []))
}

/**
 * Whether a git run was stopped for taking longer than TIMEOUT_MS: execFile kills it then and sets `killed` on
 * the error (its `code` is null). A git that hangs answers the next run no sooner, so such a failure is not asked again.
 */
const gitTimedOut = (error: unknown): boolean => (error as { killed?: unknown } | null)?.killed === true

/**
 * Whether `root` is outside any git work tree: `git rev-parse --is-inside-work-tree` ends with git's
 * fatal exit code 128 there. Any other failure (a timeout, no git) says nothing, so it is not taken as outside.
 */
async function outsideGit(root: string, run: GitRunner): Promise<boolean> {
  return run(root, ['rev-parse', '--is-inside-work-tree']).then(
    () => false,
    (error: unknown) => (error as { code?: unknown } | null)?.code === 128,
  )
}

/** A `git worktree list` that failed (ticketWorktrees rejected): the reason, for readBranches. */
export interface WorktreeListError {
  error: string
}

/** The rejection of ticketWorktrees as a WorktreeListError: `ticketWorktrees(root).catch(worktreeListError)`. */
export const worktreeListError = (error: unknown): WorktreeListError => ({ error: `git worktree list failed: ${errorOf(error).message}` })

/** A branch of a Ticket in one of the repositories it names (ticketBranches). */
export interface RepoTicketBranch {
  /** The repository's name in the Profile (`_resolved.repos`). */
  repo: string
  /** Its checkout. */
  path: string
  branch: string
  head: string
  epic: string
  num: number
}

/**
 * The branches of the Tickets of a Project over several repositories (ADR-0104, item 2). One branch name stands in the
 * checkout of each repository a Ticket names by its `Repo:` lines (repoFactsOf), so a branch is the Ticket's by the
 * pair (repo, branch): branchNamesTicket is asked only of the Tickets that name that repository. Every local branch
 * counts, checked out or not: `parallel: single` works without worktrees. In the order of `checkouts`, then of the
 * branch names; a checkout no Ticket names is not asked, and one outside git gives nothing — nor does a folder that is
 * not the top level of its own repository: git would walk up from it and give a parent repository's branches as this
 * repository's. `run` runs a git command in a folder and rejects when it fails (the stages' runner in main). Only reads.
 */
export async function ticketBranches(
  checkouts: readonly { name: string; path: string }[],
  tickets: readonly Pick<Ticket, 'epic' | 'num' | 'branch' | 'repo' | 'pr' | 'repos' | 'prs' | 'releases'>[],
  run: (cwd: string, args: string[]) => Promise<string> = git,
): Promise<RepoTicketBranch[]> {
  const named = tickets.map((ticket) => ({ ticket, repos: repoFactsOf(ticket).repos }))
  const found = await Promise.all(
    checkouts.map(async ({ name, path }): Promise<RepoTicketBranch[]> => {
      const own = named.filter(({ repos }) => repos.includes(name)).map(({ ticket }) => ticket)
      if (own.length === 0) return []
      if (!(await isTopLevel(path, run))) return []
      const listed = await run(path, ['for-each-ref', '--format=%(refname:lstrip=2)%09%(objectname)', 'refs/heads']).catch(() => '')
      const result: RepoTicketBranch[] = []
      for (const line of listed.split('\n')) {
        const [branch, head] = line.replace(/\r$/u, '').split('\t')
        if (!branch || !head) continue
        const ticket = own.find((each) => branchNamesTicket(branch, each))
        if (ticket) result.push({ repo: name, path, branch, head, epic: ticket.epic, num: ticket.num })
      }
      return result
    }),
  )
  return found.flat()
}

/**
 * Whether `folder` is the top level of a git work tree (`rev-parse --show-toplevel`), compared by their real paths:
 * git gives the real one, with `/` on Windows too. False outside git and when either path does not resolve.
 */
export async function isTopLevel(folder: string, run: (cwd: string, args: string[]) => Promise<string>): Promise<boolean> {
  try {
    const top = (await run(folder, ['rev-parse', '--show-toplevel'])).trim()
    return top !== '' && (await realpath(top)) === (await realpath(folder))
  } catch {
    return false
  }
}

/** Runs `tasks` with at most `limit` in flight. */
async function inPool<T>(tasks: (() => Promise<T>)[], limit: number): Promise<T[]> {
  const results: T[] = new Array(tasks.length)
  let next = 0
  const worker = async () => {
    while (next < tasks.length) {
      const index = next
      next += 1
      results[index] = await tasks[index]!()
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker))
  return results
}

/**
 * Brings the branch cache up to date: a branch is read again when its head moved, when it is new,
 * or when its last read failed and the wait after it (BRANCH_RETRY_MS) is over; branches whose
 * worktree is gone, or whose Ticket the checkout does not know, drop out. A failed read keeps what
 * the last read that worked said, so a Ticket claimed in the branch does not fall back to the
 * checkout's open for one timeout. A failed list of the worktrees (WorktreeListError) is such a
 * failed read for every branch at once (unlistedBranches).
 */
export async function readBranches(
  root: string,
  checkout: CheckoutModel,
  worktrees: TicketWorktree[] | WorktreeListError,
  previous: BranchCache,
  run: EpicStatusRunner,
  { concurrency = 4, now = Date.now, retryMs = BRANCH_RETRY_MS }: BranchReadOptions = {},
): Promise<BranchCache> {
  if (!Array.isArray(worktrees)) return unlistedBranches(checkout, previous, worktrees.error, now(), retryMs)
  const known = new Set(checkout.tickets.map(ticketKey))
  const next: BranchCache = new Map()
  const stale: TicketWorktree[] = []
  const at = now()
  for (const worktree of worktrees) {
    const ref = parseTicketBranch(worktree.branch)!
    if (!known.has(ticketKey(ref)) || next.has(worktree.branch)) continue
    const cached = previous.get(worktree.branch)
    if (cached && cached.head === worktree.head && (cached.retry === null || at < cached.retry.at)) next.set(worktree.branch, cached)
    else stale.push(worktree)
  }

  const settle = (worktree: TicketWorktree, answer: RefAnswer): [string, BranchSnapshot] => {
    if (answer.ok) {
      const ref = parseTicketBranch(worktree.branch)!
      const own = answer.snapshot.tickets.find((ticket) => ticket.epic === ref.epic && ticket.num === ref.num)
      const ticket = own ? { epic: own.epic, num: own.num, ...statusFacts(own) } : null
      return [worktree.branch, { head: worktree.head, ticket, error: null, retry: null }]
    }
    const before = previous.get(worktree.branch)
    // A new head starts the waits over: the commit may have fixed what failed.
    const failures = (before?.head === worktree.head ? (before.retry?.failures ?? 0) : 0) + 1
    return [worktree.branch, { head: worktree.head, ticket: before?.ticket ?? null, error: errorOf(answer.error).message, retry: { at: now() + retryWait(retryMs, failures), failures } }]
  }
  // Several branches in one run of epic-status (worfy-perf ticket 07); one by one when there is one, when the script
  // reads one ref a run, or when the run with several fails as a whole (a crash on one branch's Ticket, a failed
  // `git cat-file`, a timeout): one bad branch then fails alone, with its own error and its own retry time.
  const together = stale.length > 1 && run.refs ? await run.refs(root, stale.map((worktree) => worktree.branch)).catch(() => null) : null
  const fresh =
    together !== null
      ? stale.map((worktree, n) => settle(worktree, together[n]!))
      : await inPool(
          stale.map((worktree) => async (): Promise<[string, BranchSnapshot]> => {
            try {
              return settle(worktree, { ok: true, snapshot: parseEpicStatus(await run(root, worktree.branch)) })
            } catch (error) {
              return settle(worktree, { ok: false, error })
            }
          }),
          concurrency,
        )
  for (const [branch, snapshot] of fresh) next.set(branch, snapshot)
  return next
}

/** The wait after `failures` failed reads in a row: one step of `retryMs` per failure, the last repeated. */
const retryWait = (retryMs: readonly number[], failures: number): number => retryMs[Math.min(failures, retryMs.length) - 1] ?? BRANCH_RETRY_MS[0]!

/**
 * The branch cache after a failed `git worktree list` (audit finding 203): which worktrees there are is unknown, so
 * none is taken as gone. Each branch read before keeps the status its last read gave and is marked failed with the
 * list's reason; each open Ticket no branch was read for gets a failed entry under its `<epic>/<NN>` branch, with
 * no head and no status. applyBranches then marks those Tickets `unreadBranch`, so none goes into a Wave as open
 * while it may be claimed in a worktree no one can list, and the waits of BRANCH_RETRY_MS ask the list again.
 */
function unlistedBranches(checkout: CheckoutModel, previous: BranchCache, reason: string, at: number, retryMs: readonly number[]): BranchCache {
  const known = new Set(checkout.tickets.map(ticketKey))
  const next: BranchCache = new Map()
  const covered = new Set<string>()
  const failed = (before: BranchSnapshot | undefined, head: string): BranchSnapshot => {
    const failures = (before?.retry?.failures ?? 0) + 1
    return { head, ticket: before?.ticket ?? null, error: reason, retry: { at: at + retryWait(retryMs, failures), failures } }
  }
  for (const [branch, before] of previous) {
    const ref = parseTicketBranch(branch)
    if (!ref || !known.has(ticketKey(ref))) continue
    next.set(branch, failed(before, before.head))
    covered.add(ticketKey(ref))
  }
  for (const ticket of checkout.tickets) {
    if (ticket.state !== 'open' || covered.has(ticketKey(ticket))) continue
    const branch = `${ticket.epic}/${String(ticket.num).padStart(2, '0')}`
    next.set(branch, failed(previous.get(branch), ''))
  }
  return next
}

/**
 * Whether a branch's status of its Ticket goes over the checkout's (ADR-0033). A branch never
 * undoes a decision merged into the checkout — blocked or done there stays — and never says `open`
 * or `none`: that is the status of the branch's base, which a branch that did not touch the
 * Ticket file still carries. So a Ticket claimed in its worktree shows `work`, and a Ticket blocked
 * in the checkout is not shown open because its old worktree branch is still there.
 */
function branchOverrides(checkout: Ticket['state'], branch: Ticket['state']): boolean {
  return checkout !== 'blocked' && checkout !== 'done' && branch !== 'open' && branch !== 'none'
}

/**
 * Lays the branch statuses over the checkout. A branch's Ticket takes the branch's `state`,
 * `statusRaw` and the header facts beside them (a blocked reason, Waits, PR) and gets `fromBranch`
 * when branchOverrides says so and the checkout does not already say the same (the claim was merged).
 */
export function applyBranches(checkout: CheckoutModel, branches: BranchCache): WorkflowModel {
  const overrides = new Map<string, { branch: string; snapshot: BranchSnapshot }>()
  const unread = new Map<string, string>()
  const branchErrors: BranchError[] = []
  for (const [branch, snapshot] of [...branches.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (snapshot.error !== null) {
      branchErrors.push({ branch, message: snapshot.error })
      const ref = parseTicketBranch(branch)
      if (ref) unread.set(ticketKey(ref), branch)
    }
    if (snapshot.ticket) overrides.set(ticketKey(snapshot.ticket), { branch, snapshot })
  }
  const tickets = checkout.tickets.map((ticket) => {
    // A branch that could not be read may hold a claim: the Ticket goes into no Wave until it is read
    // (shared/workflow/waves.ts). Blocked and done in the checkout stand whatever a branch says.
    const unreadBranch = unread.get(ticketKey(ticket))
    const marked = unreadBranch === undefined || ticket.state === 'blocked' || ticket.state === 'done' ? ticket : { ...ticket, unreadBranch }
    const override = overrides.get(ticketKey(ticket))
    const fromBranch = override?.snapshot.ticket
    if (!override || !fromBranch || !branchOverrides(ticket.state, fromBranch.state) || fromBranch.statusRaw === ticket.statusRaw) return marked
    return { ...marked, ...statusFacts(fromBranch), fromBranch: override.branch }
  })
  return { ...checkout, tickets, branchErrors }
}

/** One full read: the checkout, then, in Full mode, every Ticket worktree branch. Never throws. */
export async function readWorkflow(
  options: ReaderOptions,
  run: EpicStatusRunner = epicStatusRunner(options.claudeHome, options.env),
  previous: BranchCache = new Map(),
): Promise<{ model: WorkflowModel; checkout: CheckoutModel; branches: BranchCache }> {
  const root = resolve(options.root)
  const layout = options.layout ?? (await readProjectLayout({ root, claudeHome: options.claudeHome, env: await options.env() }))
  if (layout.failed) {
    // Where the Tickets live is unknown: the reason, not a guess (src/main/workflow/folder.ts).
    const checkout = failedCheckout(root, layout)
    return { model: { ...checkout, branchErrors: [] }, checkout, branches: new Map() }
  }
  // The main branch as it is now (ADR-0107); this read fetches nothing, the watcher does (watch.ts).
  const source = await resolveSource(root, layout)
  const checkout = await readCheckout(root, run, layout.ticketsRoot, layout.headings, source)
  // Silent mode: no `--ref` (the Harness answers it with exit code 3), no status from branches.
  if (checkout.error || layout.mode === 'silent') return { model: { ...checkout, branchErrors: [] }, checkout, branches: new Map() }
  // A failed list is asked again at once: a read like this one may have no last good value to keep (audit finding 203).
  // Not after a timeout: a hung git would hold the read, and Autopilot's queue behind it, for another TIMEOUT_MS.
  const list = () => ticketWorktrees(root, options.git, source.kind === 'ref')
  const worktrees = await list()
    .catch((error: unknown) => (gitTimedOut(error) ? Promise.reject(error) : list()))
    .catch(worktreeListError)
  if (!Array.isArray(worktrees) && options.listFailure === 'error') {
    return { model: { ...checkout, epics: [], tickets: [], error: { code: 'failed', message: worktrees.error }, branchErrors: [] }, checkout, branches: new Map() }
  }
  const branches = await readBranches(root, checkout, worktrees, previous, run, options.concurrency === undefined ? {} : { concurrency: options.concurrency })
  return { model: applyBranches(checkout, branches), checkout, branches }
}
