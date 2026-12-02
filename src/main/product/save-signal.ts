// The save signal of a Product Session (Epic worfy-product-session, ticket 04; the spec, the section on
// saving `docs/product/`, the owner's answers Q5 and Q6). A Product Session never touches git: when the owner
// says «save» its agent calls `product_save` (src/main/mcp/mind-map-server.ts), and when the owner closes
// its Node (NodeSessions.close) main does the same. Both come here.
//
// - Full mode: `git status --porcelain=v2 -- docs/product` in the Project root, then the changed files against the
//   main branch (below). main runs only reads, never a fetch, and commits nothing. With changes, the Project's
//   Orchestrator gets a message — the changed files, their topics, and the request to save them with an ordinary
//   docs PR without touching the tree's other changes — through Session.send: a busy Orchestrator queues it for
//   after its turn (MessageQueue, src/main/agent/queue.ts). No changes, no message.
// - Against the main branch (worfy-polish ticket 198): the branch of ADR-0107 as the last fetch brought it, not the
//   checkout's HEAD, which may lag behind. Contents are compared by git's own hash, so line endings that git
//   converts are no difference. A file equal to main is not named. A file equal to an earlier version of main is
//   named apart, not to be saved: its copy would undo what main changed since. The main branch unknown or not read:
//   every file git status gives, and a line that says so.
// - The message ends with the commands that bring the Project's folder to main after the merge (checkoutSteps). The
//   Orchestrator runs them: worfy itself writes nothing into the repository (ADR-0005).
// - The same changes signalled twice — the same files with the same contents — make one message, not two.
// - Silent mode: the files live in `<Workflow folder>/product/`, outside git; nothing to save, no message.
// - While Autopilot runs the Orchestrator, nothing is sent: the message would land in a run's Session.
import { createHash } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PRODUCT_FULL_DIR, isProductTopicName, CRITIC_DIR } from '../../shared/product/paths'
import { resolveSource, type MainRef, type SourceLayout } from '../workflow/main-ref'

/** Where the Project's workflow lives, and which branch is its main one; a ProjectLayout (src/main/workflow/folder.ts) is one. */
interface SaveLayout {
  mode: 'full' | 'silent'
  failed: boolean
  finish?: SourceLayout['finish']
  mainBranch?: SourceLayout['mainBranch']
}

/** What the signal needs of a Project; the app's stores by default (appSaveSignal). */
export interface SaveSignalDeps {
  /** The Project's root; rejects for a Project that is not in the list. */
  projectRoot(projectId: string): string | Promise<string>
  /** Where the Project's workflow lives: `failed` when the Harness did not answer. */
  layout(root: string): Promise<SaveLayout>
  /** Runs git with `args`, only commands that read; resolves to its stdout. */
  git(args: readonly string[]): Promise<string>
  /** True while Autopilot runs the Project's Orchestrator. */
  unattended(projectId: string): boolean | Promise<boolean>
  /** Sends `text` to the Project's Orchestrator: at once when it is idle, queued after its turn when busy. */
  send(projectId: string, text: string): Promise<void>
  /** Reads a file of the Project for the fingerprint of the changes; fs by default. */
  read?(path: string): Promise<Buffer>
}

/** One changed file under docs/product, by git's status; against the main branch once compared with it. */
export interface ChangedFile {
  /** Relative to the Project root, with `/`. */
  path: string
  change: 'new' | 'modified' | 'deleted'
}

/** The changed files against the main branch. */
export interface Compared {
  /** The files to save: those that differ from main. */
  files: ChangedFile[]
  /** The files equal to an earlier version of main, which main changed or removed since. */
  older: ChangedFile[]
  /** The main branch they were compared with; null when the files are those git status gave. */
  main: MainRef | null
  /** Why they could not be compared; null when they were, or need not be. */
  reason: string | null
}

export type SaveOutcome =
  | { kind: 'sent'; files: ChangedFile[]; older: ChangedFile[]; topics: string[] }
  | { kind: 'already'; files: ChangedFile[] }
  | { kind: 'nothing' }
  | { kind: 'silent' }
  | { kind: 'autopilot' }
  | { kind: 'unknown'; reason: string }

/** The folder git is asked about, relative to the Project root. */
const PRODUCT_PATH = PRODUCT_FULL_DIR.join('/')

/**
 * The git arguments of the first read: porcelain v2, NUL-separated, every untracked file listed by itself, a rename
 * told as the deleted and the new file it is. Version 2 starts every entry with its type, never with a blank, so
 * output trimmed by the runner (runGit) still parses.
 */
export const statusArgs = (root: string): string[] => ['-C', root, 'status', '--porcelain=v2', '-z', '--untracked-files=all', '--no-renames', '--', PRODUCT_PATH]

/** How many fields come before the path of each entry type of porcelain v2. */
const FIELDS_BEFORE_PATH: Readonly<Record<string, number>> = { '1': 8, u: 10, '?': 1 }

/** The files of `git status --porcelain=v2 -z --no-renames` output. */
export function changedFiles(output: string): ChangedFile[] {
  const files: ChangedFile[] = []
  for (const entry of output.split('\0')) {
    const type = entry.slice(0, 1)
    const before = FIELDS_BEFORE_PATH[type]
    if (before === undefined) continue
    let rest = entry
    for (let field = 0; field < before; field++) rest = rest.slice(rest.indexOf(' ') + 1)
    const xy = type === '?' ? '??' : entry.slice(2, 4)
    const change: ChangedFile['change'] = type === '?' || xy.includes('A') ? 'new' : xy.includes('D') ? 'deleted' : 'modified'
    if (rest !== '') files.push({ path: rest, change })
  }
  return files.sort((a, b) => a.path.localeCompare(b.path))
}

/** The topics the files belong to: `docs/product/<topic>/…`, not the critic's folder. */
export function changedTopics(files: readonly ChangedFile[]): string[] {
  const topics = new Set<string>()
  for (const { path } of files) {
    const parts = path.split('/')
    const topic = parts[2]
    if (parts.length > 3 && topic !== undefined && topic !== CRITIC_DIR && isProductTopicName(topic)) topics.add(topic)
  }
  return [...topics].sort()
}

// ── against the main branch ──────────────────────────────────────────────────

type Git = SaveSignalDeps['git']

/** How many paths one git command gets: a command line on Windows ends at 32 767 characters. */
const PATHS_PER_CALL = 50

function* chunks(paths: readonly string[]): Generator<string[]> {
  for (let at = 0; at < paths.length; at += PATHS_PER_CALL) yield paths.slice(at, at + PATHS_PER_CALL)
}

/** The hash of each file main has below the product folder, by path from the top level. */
async function mainHashes(git: Git, main: MainRef): Promise<Map<string, string>> {
  const hashes = new Map<string, string>()
  const listed = await git(['-C', main.top, 'ls-tree', '-r', '-z', '--full-tree', main.sha, '--', main.ticketsRel])
  for (const entry of listed.split('\0')) {
    const tab = entry.indexOf('\t')
    if (tab !== -1) hashes.set(entry.slice(tab + 1), entry.slice(0, tab).split(' ')[2]!)
  }
  return hashes
}

/**
 * The hash `git add` would store for each file of the working tree; null for a file that is not there, '' for what
 * is no plain file (a link, a folder that is a repository of its own): it equals no version of main.
 */
async function workHashes(git: Git, top: string, paths: readonly string[]): Promise<Map<string, string | null>> {
  const hashes = new Map<string, string | null>()
  const plain: string[] = []
  for (const path of paths) {
    const found = await lstat(join(top, path)).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null
      throw error
    })
    if (found?.isFile() === true) plain.push(path)
    else hashes.set(path, found === null ? null : '')
  }
  for (const some of chunks(plain)) {
    const lines = (await git(['-C', top, 'hash-object', '--', ...some])).trim().split(/\r?\n/)
    if (lines.length !== some.length) throw new Error(`git hash-object answered for ${lines.length} of ${some.length} files`)
    some.forEach((path, at) => hashes.set(path, lines[at]!))
  }
  return hashes
}

/** A change of one file in `git log --raw --no-abbrev`: its hash before and after. */
const RAW_CHANGE = /:\d{6} \d{6} ([0-9a-f]+) ([0-9a-f]+) [A-Z]\d*$/

/** The first-parent history of main, as raw changes; no setting of the machine (log.follow, log.showSignature) changes its form. */
const PAST_OPTIONS = ['--format=', '--raw', '--no-abbrev', '--no-renames', '--no-follow', '--no-color', '--no-show-signature', '-z', '--first-parent', '--diff-merges=first-parent']

/** Every hash each of the files ever had on main, by path. */
async function pastHashes(git: Git, main: MainRef, paths: readonly string[]): Promise<Map<string, Set<string>>> {
  const past = new Map<string, Set<string>>()
  for (const some of chunks(paths)) {
    const parts = (await git(['-C', main.top, '--literal-pathspecs', 'log', ...PAST_OPTIONS, main.sha, '--', ...some])).split('\0')
    for (let at = 0; at + 1 < parts.length; at++) {
      const change = RAW_CHANGE.exec(parts[at]!)
      if (change === null) continue
      const path = parts[++at]!
      past.set(path, (past.get(path) ?? new Set<string>()).add(change[1]!).add(change[2]!))
    }
  }
  return past
}

/** The files changed against HEAD as they are against main; rejects when git does. */
async function againstMain(git: Git, main: MainRef, changed: readonly ChangedFile[]): Promise<Pick<Compared, 'files' | 'older'>> {
  const paths = changed.map((file) => file.path)
  const [inMain, here] = await Promise.all([mainHashes(git, main), workHashes(git, main.top, paths)])
  const different = paths.filter((path) => (inMain.get(path) ?? null) !== here.get(path))
  const past = await pastHashes(git, main, different.filter((path) => Boolean(here.get(path))))
  const files: ChangedFile[] = []
  const older: ChangedFile[] = []
  for (const path of different) {
    const hash = here.get(path) ?? null
    const change = hash === null ? 'deleted' : inMain.has(path) ? 'modified' : 'new'
    const into = hash !== null && past.get(path)?.has(hash) === true ? older : files
    into.push({ path, change })
  }
  return { files, older }
}

// ── the message ──────────────────────────────────────────────────────────────

/** `origin/main` of `refs/remotes/origin/main`. */
const shortRef = (main: MainRef): string => main.ref.replace(/^refs\/(?:remotes|heads)\//, '')

/** `text` as one word of a POSIX shell. */
const shellWord = (text: string): string => (/^[\w./@+-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`)

/**
 * The commands that bring the Project's folder to main once the PR is merged, whatever was saved or edited there
 * since. git refuses to move onto main while a file it would write is untracked or modified, even one that equals
 * main already; a file whose index entry is main's already it leaves alone. So the second command gives every file
 * under docs/product that differs from HEAD the index entry main has for it, which writes no file, and the move
 * after it keeps all of them as they are: equal to main — clean, edited since — modified, deleted since — deleted.
 * No copy is removed, set aside or put back. The name at the end of that command is no file of any commit: with an
 * empty list and no name it would reset the whole checkout to main.
 */
export function checkoutSteps(main: MainRef): string[] {
  const ref = shellWord(shortRef(main))
  return [
    "After the merge, bring the checkout in the Project's folder to main, so that Sessions there read what was saved. In Bash, in that folder:",
    '',
    '    git fetch origin',
    `    { git diff -z --name-only --no-renames --relative HEAD -- ${PRODUCT_PATH}; git ls-files -z --others -- ${PRODUCT_PATH}; } | xargs -0 git --literal-pathspecs reset -q ${ref} -- ${PRODUCT_PATH}/.worfy-no-such-file`,
    '',
    'Then, on a detached HEAD:',
    '',
    `    git checkout --detach ${ref}`,
    '',
    `Or, on the branch ${main.fetchBranch ?? shortRef(main)}:`,
    '',
    `    git merge --ff-only ${ref}`,
    '',
    "On any other branch leave the checkout there. These commands change no file that was edited under docs/product: the second one sets index entries only, and later edits stay as uncommitted changes. If git refuses, the files it names hold someone's edits: force, stash, remove and overwrite nothing, and tell the owner which files they are.",
  ]
}

/** The message the Orchestrator gets. */
export function saveMessage(compared: Compared, topics: readonly string[]): string {
  const { files, older, main, reason } = compared
  const lines = ['Product Session save request: the Product Session of this Project changed files under docs/product/ that are not committed yet.', '']
  if (files.length > 0) {
    lines.push(`Topics: ${topics.length === 0 ? '(none: files outside a topic folder)' : topics.join(', ')}`, 'Changed files:', ...files.map((file) => `- ${file.path} (${file.change})`), '')
  }
  if (reason !== null) lines.push(`Could not compare these files with main: ${reason}. Check each against main before saving it.`, '')
  if (older.length > 0) {
    lines.push(
      'Older than main, do not save (each equals an earlier version that main has changed or removed since; leave the copies, tell the owner):',
      ...older.map((file) => `- ${file.path}`),
      '',
    )
  }
  lines.push(
    files.length === 0
      ? 'Nothing to save: every other file equals main.'
      : 'Save exactly these files with an ordinary docs PR: a branch from the main branch, a commit, a PR, green CI, merge. Do not touch the other changes of the working tree. Where main has an edit that a file here lacks, do not undo it: leave that file out and tell the owner.',
  )
  // A local main (local-green) gets no commands: its merge is made in a folder of this machine.
  if (main !== null && main.fetchBranch !== null) lines.push('', ...checkoutSteps(main))
  return lines.join('\n')
}

/** What `product_save` answers the agent. */
export function saveAnswer(outcome: SaveOutcome): string {
  switch (outcome.kind) {
    case 'sent': {
      const asked =
        outcome.files.length === 0
          ? 'No changed file of docs/product is to be saved; the Orchestrator was told so.'
          : `Asked the Orchestrator to save ${outcome.files.length} changed file(s) of docs/product with a docs PR: ${outcome.files.map((file) => file.path).join(', ')}.`
      return outcome.older.length === 0 ? asked : `${asked} Older than main, not asked to be saved: ${outcome.older.map((file) => file.path).join(', ')}.`
    }
    case 'already':
      return 'The Orchestrator was already asked to save these changes; nothing new to save.'
    case 'nothing':
      return 'nothing to save'
    case 'silent':
      return 'Silent mode: nothing to save'
    case 'autopilot':
      return 'Autopilot runs the Orchestrator now: nothing was sent. Save again after Autopilot stops.'
    case 'unknown':
      return `Could not check docs/product for changes: ${outcome.reason}. Nothing was sent.`
  }
}

export class SaveSignal {
  /** The fingerprint of the changes last sent, by Project. */
  private readonly sent = new Map<string, string>()
  /** One signal at a time per Project, so two at once never send twice. */
  private readonly chains = new Map<string, Promise<unknown>>()

  constructor(private readonly deps: SaveSignalDeps) {}

  /** Checks the Project's docs/product and asks its Orchestrator to save the changes; never rejects. */
  signal(projectId: string): Promise<SaveOutcome> {
    const before = this.chains.get(projectId) ?? Promise.resolve()
    const next = before.then(() => this.once(projectId))
    const settled = next.catch(() => undefined)
    this.chains.set(projectId, settled)
    void settled.then(() => {
      if (this.chains.get(projectId) === settled) this.chains.delete(projectId)
    })
    return next
  }

  private async once(projectId: string): Promise<SaveOutcome> {
    try {
      const root = await this.deps.projectRoot(projectId)
      const layout = await this.deps.layout(root)
      if (layout.failed) return { kind: 'unknown', reason: 'the Project\'s profile did not answer, so it is not known whether it is in Full or Silent mode' }
      if (layout.mode === 'silent') return { kind: 'silent' }
      const compared = await this.compare(root, layout, changedFiles(await this.deps.git(statusArgs(root))))
      const { files, older } = compared
      if (files.length === 0 && older.length === 0) {
        this.sent.delete(projectId)
        return { kind: 'nothing' }
      }
      const print = `${await this.fingerprint(root, files)} ${await this.fingerprint(root, older)}`
      if (this.sent.get(projectId) === print) return { kind: 'already', files }
      if (await this.deps.unattended(projectId)) return { kind: 'autopilot' }
      const topics = changedTopics(files)
      await this.deps.send(projectId, saveMessage(compared, topics))
      this.sent.set(projectId, print)
      return { kind: 'sent', files, older, topics }
    } catch (error) {
      return { kind: 'unknown', reason: error instanceof Error ? error.message : String(error) }
    }
  }

  /** The changed files against main; as git status gave them, with the reason, when main is unknown or not read. Never rejects. */
  private async compare(root: string, layout: SaveLayout, changed: ChangedFile[]): Promise<Compared> {
    const asGiven = { files: changed, older: [], main: null }
    if (changed.length === 0) return { ...asGiven, reason: null }
    const { git } = this.deps
    try {
      // The folder whose place in the repository is asked for is the product folder, not the Tickets.
      const place: SourceLayout = { mode: 'full', ticketsRoot: join(root, ...PRODUCT_FULL_DIR), finish: layout.finish ?? null, mainBranch: layout.mainBranch ?? null }
      const source = await resolveSource(root, place, { git: (cwd, args) => git(['-C', cwd, ...args]), details: false })
      if (source.kind === 'ref') return { ...(await againstMain(git, source, changed)), main: source, reason: null }
      // local-green on main or on a Ticket's branch: main is worked on in this very folder, and git status is the answer.
      if (source.reason === null && layout.finish === 'local-green') return { ...asGiven, reason: null }
      return { ...asGiven, reason: source.reason === null ? `${PRODUCT_PATH} is outside the repository of the Project` : 'the main branch does not resolve' }
    } catch (error) {
      const [line] = (error instanceof Error ? error.message : String(error)).split(/\r?\n/)
      return { ...asGiven, reason: line!.replace(/\.$/, '') }
    }
  }

  /** The changed files with a hash of what each holds now: a new edit of a file already changed is a new change. */
  private async fingerprint(root: string, files: readonly ChangedFile[]): Promise<string> {
    const read = this.deps.read ?? ((path: string) => readFile(path))
    const hash = createHash('sha256')
    for (const file of files) {
      let content: string
      try {
        content = createHash('sha256').update(await read(join(root, file.path))).digest('hex')
      } catch {
        content = 'unreadable'
      }
      hash.update(`${file.change}\0${file.path}\0${content}\0`)
    }
    return hash.digest('hex')
  }
}

let shared: SaveSignal | null = null

/** The app's save signal, made on first use. The app's stores are imported then, so a test of SaveSignal never loads Electron. */
export function appSaveSignal(): SaveSignal {
  shared ??= new SaveSignal({
    projectRoot: async (projectId) => (await import('../projects/store')).projectStore().get(projectId).path,
    layout: async (root) => (await import('../workflow/folder')).projectLayouts().get(root),
    git: async (args) => (await import('../projects/store')).runGit(args),
    unattended: async (projectId) => (await import('../agent/app-orchestrators')).sharedOrchestrators().isUnattended(projectId),
    send: async (projectId, text) => {
      const [{ sharedOrchestrators }, { sharedRegistry }] = await Promise.all([import('../agent/app-orchestrators'), import('../agent/app-registry')])
      const view = await sharedOrchestrators().open(projectId)
      if (view.sessionId === null) throw new Error('the Orchestrator has no Session')
      sharedRegistry().get(view.sessionId).send(text)
    },
  })
  return shared
}
