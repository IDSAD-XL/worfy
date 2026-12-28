// The save signal of a Product Session (Epic worfy-product-session, ticket 04; the spec, the section on
// saving `docs/product/`, the owner's answers Q5 and Q6). A Product Session never touches git: when the owner
// says «save» its agent calls `product_save` (src/main/mcp/mind-map-server.ts), and when the owner closes
// its Node (NodeSessions.close) main does the same. Both come here. `product_save` answers the agent; after a Close or an
// Archive nobody asks, so when nothing was sent though files may wait to be saved, the windows are told (unsentAnswer,
// src/main/agent/app-node-sessions.ts; worfy-polish ticket 453).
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
// - The same changes signalled twice — the same files with the same contents — make one message, not two, unless the
//   signal says `again`: the owner's word that the first message came to nothing (taken off the queue, no docs PR).
// - Silent mode: the files live in `<Workflow folder>/product/`, outside git; nothing to save, no message.
// - While Autopilot runs the Orchestrator, nothing is sent: the message would land in a run's Session.
// - «Save» of the Epic overview (worfy-epic-overview ticket 11; ADR-0123, point 5) extends the message past
//   docs/product: the unsaved edits of Full mode kept in worfy's data folder (src/main/storage/epic-edits.ts), each with
//   its path, the version of main it was made on and its text, go to the Orchestrator through the same send
//   (saveOverview, collected by src/main/ipc/epic-edit.ts). An edit whose file main changed after its version is named
//   apart, not to be saved. Only the person's «Save» sends them: product_save and the close of a Node never do.
import { createHash } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PRODUCT_FULL_DIR, isProductTopicName, CRITIC_DIR } from '../../shared/product/paths'
import { mainBranch, resolveSource, type MainRef, type SourceLayout } from '../workflow/main-ref'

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

/** How a save is asked for. */
export interface SaveAsk {
  /** Send the same changes once more, though they were sent already. */
  again?: boolean | undefined
}

/** One changed file under docs/product, by git's status; against the main branch once compared with it. */
export interface ChangedFile {
  /** Relative to the Project root, with `/`. */
  path: string
  change: 'new' | 'modified' | 'deleted'
}

/** The main branch of the Project: its full ref, its commit, and the branch of origin it is, null for a local one. */
export type MainBranch = Pick<MainRef, 'ref' | 'sha' | 'fetchBranch'>

/** The changed files against the main branch. */
export interface Compared {
  /** The files to save: those that differ from main. */
  files: ChangedFile[]
  /** The files equal to an earlier version of main, which main changed or removed since. */
  older: ChangedFile[]
  /** The main branch they were compared with; null when the files are those git status gave. */
  main: MainBranch | null
  /** Why they could not be compared; null when they were. */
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

/**
 * The files of `git status --porcelain=v2 -z --no-renames` output, each once. git names them from the top level of the
 * repository; `prefix` is the Project root there (`packages/app/`, '' at the top), and is cut off.
 */
export function changedFiles(output: string, prefix: string): ChangedFile[] {
  const files = new Map<string, ChangedFile['change']>()
  for (const entry of output.split('\0')) {
    const type = entry.slice(0, 1)
    const before = FIELDS_BEFORE_PATH[type]
    if (before === undefined) continue
    let rest = entry
    for (let field = 0; field < before; field++) rest = rest.slice(rest.indexOf(' ') + 1)
    const xy = type === '?' ? '??' : entry.slice(2, 4)
    const change: ChangedFile['change'] = type === '?' || xy.includes('A') ? 'new' : xy.includes('D') ? 'deleted' : 'modified'
    if (rest === '') continue
    const path = rest.startsWith(prefix) ? rest.slice(prefix.length) : rest
    // Two entries of one path: deleted in the index and untracked on the disk, so there with whatever it holds now.
    files.set(path, files.has(path) ? 'modified' : change)
  }
  return [...files].map(([path, change]) => ({ path, change })).sort((a, b) => a.path.localeCompare(b.path))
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

// Every command runs in the Project root, and its paths are relative to it.

/** The hash of each file main has below the product folder, by path. */
async function mainHashes(git: Git, root: string, main: MainBranch): Promise<Map<string, string>> {
  const hashes = new Map<string, string>()
  const listed = await git(['-C', root, 'ls-tree', '-r', '-z', main.sha, '--', PRODUCT_PATH])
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
async function workHashes(git: Git, root: string, paths: readonly string[]): Promise<Map<string, string | null>> {
  const hashes = new Map<string, string | null>()
  const plain: string[] = []
  for (const path of paths) {
    const found = await lstat(join(root, path)).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null
      throw error
    })
    if (found?.isFile() === true) plain.push(path)
    else hashes.set(path, found === null ? null : '')
  }
  for (const some of chunks(plain)) {
    const lines = (await git(['-C', root, 'hash-object', '--', ...some])).trim().split(/\r?\n/)
    if (lines.length !== some.length) throw new Error(`git hash-object answered for ${lines.length} of ${some.length} files`)
    some.forEach((path, at) => hashes.set(path, lines[at]!))
  }
  return hashes
}

/** A change of one file in `git log --raw --no-abbrev`: its hash before and after. */
const RAW_CHANGE = /:\d{6} \d{6} ([0-9a-f]+) ([0-9a-f]+) [A-Z]\d*$/

/** The first-parent history of main, as raw changes; no setting of the machine (log.follow, log.showSignature) changes its form. */
const PAST_OPTIONS = ['--format=', '--raw', '--no-abbrev', '--no-renames', '--no-follow', '--no-color', '--no-show-signature', '--relative', '-z', '--first-parent', '--diff-merges=first-parent']

/** One change of a file on main: its hash before and after; all zeros for no file. */
export interface MainChange {
  before: string
  after: string
}

/** The changes of each file on the first-parent history of main, oldest first, by path; the paths relative to `root`. */
export async function mainChanges(git: Git, root: string, main: MainBranch, paths: readonly string[]): Promise<Map<string, MainChange[]>> {
  const changes = new Map<string, MainChange[]>()
  for (const some of chunks(paths)) {
    const parts = (await git(['-C', root, '--literal-pathspecs', 'log', ...PAST_OPTIONS, main.sha, '--', ...some])).split('\0')
    for (let at = 0; at + 1 < parts.length; at++) {
      const change = RAW_CHANGE.exec(parts[at]!)
      if (change === null) continue
      const path = parts[++at]!
      changes.set(path, [...(changes.get(path) ?? []), { before: change[1]!, after: change[2]! }])
    }
  }
  // git log gives the newest first.
  for (const list of changes.values()) list.reverse()
  return changes
}

/** Every hash each of the files ever had on main, by path. */
async function pastHashes(git: Git, root: string, main: MainBranch, paths: readonly string[]): Promise<Map<string, Set<string>>> {
  const past = new Map<string, Set<string>>()
  for (const [path, changes] of await mainChanges(git, root, main, paths)) past.set(path, new Set(changes.flatMap((change) => [change.before, change.after])))
  return past
}

/** The files changed against HEAD as they are against main; rejects when git does. */
async function againstMain(git: Git, root: string, main: MainBranch, changed: readonly ChangedFile[]): Promise<Pick<Compared, 'files' | 'older'>> {
  const paths = changed.map((file) => file.path)
  const [inMain, here] = await Promise.all([mainHashes(git, root, main), workHashes(git, root, paths)])
  const different = paths.filter((path) => (inMain.get(path) ?? null) !== here.get(path))
  const past = await pastHashes(git, root, main, different.filter((path) => Boolean(here.get(path))))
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
const shortRef = (main: Pick<MainRef, 'ref'>): string => main.ref.replace(/^refs\/(?:remotes|heads)\//, '')

/** `text` as one word of a POSIX shell. */
const shellWord = (text: string): string => (/^[\w./@+-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`)

/** What of a git folder says that an operation is in progress. */
const OPERATIONS = ['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG']

/**
 * The commands that bring the Project's folder to main once the PR is merged, whatever was saved or edited there
 * since: one script, pasted whole. `named` are the paths the message names for saving.
 *
 * git refuses to move onto main while a file it would write is untracked or modified, even one that equals main
 * already; a file whose index entry is main's already it leaves alone. So the `reset` gives every file under
 * docs/product that differs from HEAD, and every named one, the index entry main has for it, which writes no file, and
 * the merge keeps all of them as they are: equal to main — clean, edited since — modified, deleted since — deleted.
 * The named ones are in the list because one put back to the version of HEAD, or deleted before HEAD had it, differs
 * from HEAD no more.
 *
 * The checks before it refuse a checkout where that could lose something: nothing is staged before the `reset`, so
 * when the merge refuses, `git reset` of the folder puts the index back as it was. The first name is no file of any
 * commit: the list is never empty, which would reset the whole checkout.
 */
export function checkoutSteps(main: Pick<MainRef, 'ref'>, branch: string, named: readonly string[]): string[] {
  const ref = shellWord(shortRef(main))
  const list = [`${PRODUCT_PATH}/.worfy-no-such-file`, ...named].map(shellWord).join(' ')
  return [
    "After the merge, bring the checkout in the Project's folder to main. One script, pasted whole into Bash in that folder:",
    '',
    ...[
      'not_moved() { echo "Not moved: $1"; return 1; }',
      '{ git fetch -q origin || not_moved "git fetch failed"; } &&',
      `{ ! git symbolic-ref -q HEAD >/dev/null || git symbolic-ref -q HEAD | grep -qxF ${shellWord(`refs/heads/${branch}`)} || not_moved "HEAD is on another branch"; } &&`,
      `( for name in ${OPERATIONS.join(' ')}; do [ ! -e "$(git rev-parse --git-path $name)" ] || { not_moved "$name is there, an operation is in progress"; exit 1; }; done ) &&`,
      '{ [ -z "$(git diff-files --name-only --diff-filter=U)" ] || not_moved "a file is unmerged"; } &&',
      '{ git diff-index --cached --quiet HEAD -- || not_moved "there are staged changes"; } &&',
      `{ git merge-base --is-ancestor HEAD ${ref} || not_moved "HEAD has commits that ${shortRef(main).replaceAll(/["$`\\!]/g, '_')} has not"; } &&`,
      `{ { printf '%s\\0' ${list}; git diff -z --name-only --no-renames --relative HEAD -- ${PRODUCT_PATH}; git ls-files -z --others -- ${PRODUCT_PATH}; } |`,
      `  git --literal-pathspecs reset -q --pathspec-from-file=- --pathspec-file-nul ${ref} -- &&`,
      `  git merge -q --ff-only --no-squash --no-autostash --no-overwrite-ignore ${ref} || { git reset -q -- ${PRODUCT_PATH}; not_moved "git refused"; }; }`,
    ].map((line) => `    ${line}`),
    '',
    'Run each script once; if the script of an earlier save message was refused, run that one first. It writes no file that was edited under docs/product: later edits stay as uncommitted changes. On "Not moved" the files and the index are as they were: change nothing, force, stash and remove nothing, and tell the owner the reason and the files git named. A file that main deleted and the owner edited is such a refusal.',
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
  if (main !== null && main.fetchBranch !== null) lines.push('', ...checkoutSteps(main, main.fetchBranch, files.map((file) => file.path)))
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
      return 'The Orchestrator was already asked to save these changes; nothing was sent again. If the owner says that message was taken off the Orchestrator\'s queue or its docs PR was not made, call product_save with again: true to send it once more.'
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

/**
 * What the person is told of the save signal of a Product Session that ended: why nothing was sent though files may wait to
 * be saved. Null: nothing to tell — the message went, or there was nothing for it.
 */
export const unsentAnswer = (outcome: SaveOutcome): string | null => (outcome.kind === 'unknown' || outcome.kind === 'autopilot' ? saveAnswer(outcome) : null)

// ── «Save» of the Epic overview ──────────────────────────────────────────────

/** One unsaved edit of the Epic overview, Full mode: what the Orchestrator commits. */
export interface OverviewEdit {
  /** Its path in the repository, `/` between the parts. */
  path: string
  /** The blob of main the edit was made on. */
  base: string
  /** The new text of the whole file. */
  text: string
}

/** An unsaved edit whose file main changed after the edit's version: named, never committed over main. */
export interface OverviewConflict {
  path: string
  base: string
  /** The blob main has now; null when main has no such file. */
  main: string | null
}

/** What «Save» of the Epic overview hands the Orchestrator. */
export interface OverviewSave {
  /** The main branch the edits were compared with. */
  main: MainBranch
  /** The edits to commit: main still has the version each was made on. */
  edits: OverviewEdit[]
  conflicts: OverviewConflict[]
}

/** The outcome of «Save»; the paths are those of the repository. */
export interface OverviewSaveOutcome {
  kind: 'sent' | 'already' | 'nothing' | 'autopilot'
  files: string[]
  conflicts: string[]
}

/**
 * The git object id of `text` as a file: SHA-1 or SHA-256 like `like`, an id of the same repository. The Orchestrator
 * checks with it that the file it wrote is the edit, byte for byte (`git hash-object`): a text that came through
 * changed — line endings, the last newline — is not committed as the owner's edit.
 */
export function blobId(text: string, like: string): string {
  const bytes = Buffer.from(text, 'utf8')
  return createHash(like.length === 64 ? 'sha256' : 'sha1')
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest('hex')
}

/** A fence of backticks longer than any run of them in `text`, so the text's own fences stay inside the block. */
const fenceFor = (text: string): string => '`'.repeat(Math.max(3, ...[...text.matchAll(/`+/gu)].map((run) => run[0].length + 1)))

/** The message «Save» of the Epic overview sends: the product_save request, for files outside docs/product. */
export function overviewSaveMessage(save: OverviewSave): string {
  const { main, edits, conflicts } = save
  const ref = shortRef(main)
  const lines = [
    "Epic overview save request: the owner edited documents of this Project in worfy's Epic overview and pressed Save. The edits are kept in worfy's data folder, not in any checkout; their texts are below.",
    '',
    `Compared with ${ref} at ${main.sha}.`,
    'Edited files (the version of main each edit was made on, and the blob of its new text):',
    ...edits.map((edit) => {
      const notes = [...(edit.text.includes('\r\n') ? ['CRLF line endings'] : []), ...(edit.text !== '' && !edit.text.endsWith('\n') ? ['no newline at the end'] : [])]
      return `- ${edit.path}: made on ${edit.base}, new blob ${blobId(edit.text, edit.base)}${notes.map((note) => `, ${note}`).join('')}`
    }),
    '',
  ]
  if (conflicts.length > 0) {
    lines.push(
      'Changed in main after the version of the edit, do not save (worfy keeps these edits and shows the owner both versions; tell the owner):',
      ...conflicts.map((each) => `- ${each.path}: made on ${each.base}, main has ${each.main ?? 'no such file'}`),
      '',
    )
  }
  lines.push(
    "Save exactly these files with an ordinary docs PR: a branch from the main branch, a commit, a PR, green CI, merge. Do not touch the other changes of the working tree, and write nothing in the Project's folder outside that branch.",
    `Before writing a file, check that the main branch still has the version the edit was made on (\`git rev-parse ${ref}:<path>\` after a fetch prints it). When it does not, main changed the file after the edit: do not write over it, leave the file out and tell the owner.`,
    'Write each text below as the whole file. `git hash-object <path>` must then print the new blob given above; when it does not, the text came through changed: leave the file out and tell the owner.',
  )
  for (const edit of edits) {
    const fence = fenceFor(edit.text)
    lines.push('', `Text of ${edit.path}:`, fence, `${edit.text.endsWith('\n') ? edit.text.slice(0, -1) : edit.text}`, fence)
  }
  return lines.join('\n')
}

export class SaveSignal {
  /** The fingerprint of the changes last sent, by Project. */
  private readonly sent = new Map<string, string>()
  /** The fingerprint of the Epic overview's edits last sent, by Project. */
  private readonly sentEdits = new Map<string, string>()
  /** One signal at a time per Project, so two at once never send twice. */
  private readonly chains = new Map<string, Promise<unknown>>()

  constructor(private readonly deps: SaveSignalDeps) {}

  /** Checks the Project's docs/product and asks its Orchestrator to save the changes; never rejects. */
  signal(projectId: string, ask: SaveAsk = {}): Promise<SaveOutcome> {
    return this.serially(projectId, () => this.once(projectId, ask))
  }

  /**
   * «Save» of the Epic overview: one message with the edits to commit and those main changed since, through the same
   * send; none without an edit to commit, while Autopilot runs, or when the same edits were sent already and `ask` does
   * not say `again`. Rejects when the send does.
   */
  saveOverview(projectId: string, save: OverviewSave, ask: SaveAsk = {}): Promise<OverviewSaveOutcome> {
    return this.serially(projectId, async () => {
      const files = save.edits.map((edit) => edit.path)
      const conflicts = save.conflicts.map((each) => each.path)
      if (files.length === 0) {
        this.sentEdits.delete(projectId)
        return { kind: 'nothing', files, conflicts }
      }
      // Not the commit of main: the same edits after a fetch are still the same request.
      const print = createHash('sha256')
        .update(JSON.stringify([save.edits, save.conflicts]))
        .digest('hex')
      if (ask.again !== true && this.sentEdits.get(projectId) === print) return { kind: 'already', files, conflicts }
      if (await this.deps.unattended(projectId)) return { kind: 'autopilot', files, conflicts }
      await this.deps.send(projectId, overviewSaveMessage(save))
      this.sentEdits.set(projectId, print)
      return { kind: 'sent', files, conflicts }
    })
  }

  /** Runs `job` after the Project's earlier signals, so two at once never send twice. */
  private serially<T>(projectId: string, job: () => Promise<T>): Promise<T> {
    const before = this.chains.get(projectId) ?? Promise.resolve()
    const next = before.then(job)
    const settled = next.catch(() => undefined)
    this.chains.set(projectId, settled)
    void settled.then(() => {
      if (this.chains.get(projectId) === settled) this.chains.delete(projectId)
    })
    return next
  }

  private async once(projectId: string, ask: SaveAsk): Promise<SaveOutcome> {
    try {
      const root = await this.deps.projectRoot(projectId)
      const layout = await this.deps.layout(root)
      if (layout.failed) return { kind: 'unknown', reason: 'the Project\'s profile did not answer, so it is not known whether it is in Full or Silent mode' }
      if (layout.mode === 'silent') return { kind: 'silent' }
      const status = await this.deps.git(statusArgs(root))
      const prefix = status === '' ? '' : (await this.deps.git(['-C', root, 'rev-parse', '--show-prefix'])).trim()
      const compared = await this.compare(root, layout, changedFiles(status, prefix))
      const { files, older } = compared
      if (files.length === 0 && older.length === 0) {
        this.sent.delete(projectId)
        return { kind: 'nothing' }
      }
      const print = `${await this.fingerprint(root, files)} ${await this.fingerprint(root, older)}`
      if (ask.again !== true && this.sent.get(projectId) === print) return { kind: 'already', files }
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
      const main = layout.finish === 'local-green' ? await this.localMain(root, layout) : await this.originMain(root, layout)
      if (main === null) return { ...asGiven, reason: 'the main branch does not resolve' }
      return { ...(await againstMain(git, root, main, changed)), main, reason: null }
    } catch (error) {
      const [line] = (error instanceof Error ? error.message : String(error)).split(/\r?\n/)
      return { ...asGiven, reason: line!.replace(/\.$/, '') }
    }
  }

  /** The main branch by the rule of ADR-0107; null when it does not resolve. */
  private async originMain(root: string, layout: SaveLayout): Promise<MainBranch | null> {
    // The folder whose place in the repository is asked for is the product folder, not the Tickets.
    const place: SourceLayout = { mode: 'full', ticketsRoot: join(root, ...PRODUCT_FULL_DIR), mainBranch: layout.mainBranch ?? null }
    const source = await resolveSource(root, place, { git: (cwd, args) => this.deps.git(['-C', cwd, ...args]), details: false })
    return source.kind === 'ref' ? source : null
  }

  /**
   * The local main branch of a Project merged locally; null when there is none. Not by resolveSource: on main or on a
   * Ticket's branch that answers with the folder itself, and here the folder is what main is compared with.
   */
  private async localMain(root: string, layout: SaveLayout): Promise<MainBranch | null> {
    const { commit } = await mainBranch((args) => this.deps.git(['-C', root, ...args]).catch(() => ''), layout.mainBranch, 'local')
    return commit === null ? null : { ref: commit.ref, sha: commit.sha, fetchBranch: null }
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
    // The login shell's environment: `git status` and `hash-object` start the clean filters of the repository (git-lfs).
    git: async (args) => {
      const [{ runGit }, { harnessScriptEnv }] = await Promise.all([import('../projects/store'), import('../harness/script-env')])
      return runGit(args, await harnessScriptEnv())
    },
    unattended: async (projectId) => (await import('../agent/app-orchestrators')).sharedOrchestrators().isUnattended(projectId),
    send: async (projectId, text) => {
      const [{ sharedOrchestrators }, { sharedRegistry }] = await Promise.all([import('../agent/app-orchestrators'), import('../agent/app-registry')])
      const view = await sharedOrchestrators().open(projectId)
      if (view.sessionId === null) throw new Error('the Orchestrator has no Session')
      // Not `own`: one whose turn has not begun when worfy quits or the agent dies would be lost, and nobody asks again.
      sharedRegistry().get(view.sessionId).send(text, [], { beside: true })
    },
  })
  return shared
}
