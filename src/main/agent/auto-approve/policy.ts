// The approval policy of unattended Sessions (worfy-auto-approve ticket 03; the Epic spec, how it
// works, items 1 and 3–6, and security, items 2–3 and 5–9). `judge` is a pure function of a
// permission request and its context — the file system comes through the context — and answers one
// Decision: allow, deny with a hint the agent can follow, park for the owner, or hard-deny, which no
// answer lifts. The mode (Shadow or On) does not change the outcome: Shadow only records it (ticket 04).
// In All (worfy-polish ticket 497) a permission request is answered "yes" before it gets here
// (permissions.ts, approveAll).
//
// The order is fixed:
// 1. a question (AskUserQuestion, a Card's question) — deny with a hint (spec, item 6; Q8 (a));
// 2. a command the parser (shell.ts) cannot judge, or a file tool path that is not absolute as given —
//    deny with a hint;
// 3. hard deny (spec, item 5): a target in a hard area (roots.ts), a program that changes the OS or app
//    settings, chmod / chown outside the roots, a force push, a push that deletes, pushes refs it does
//    not name or reaches the default branch or a branch of another worktree, a delete of the default
//    branch or of a branch of another worktree, a checkout of either, a commit on either, running what
//    was downloaded, sending a file from outside the roots;
// 4. without the home folder nothing else is approved (deny);
// 5. deny with a hint where the agent can rewrite: a symbolic link on a path or a moved root, a path
//    whose place cannot be told, git config, hooks, attributes or submodules (spec, security, item 9),
//    a copy that brings them along, a whole root deleted, a command that writes and deletes nothing
//    (ticket 01, category bash-other);
// 6. allow when every target is inside the roots and an allow rule (ALLOW_RULES) passes every action;
// 7. else park (Q3 (c)): parsed, but only the owner can decide.
//
// Hints are constants of this module, in English, never a piece of the request (spec, security,
// item 8). Git facts come from ShellAction.git, never from the words of the command; the URL a
// remote name stands for is in the repository's git config, which is not read here, so a push is
// never allowed (at most parked).
import { bothEnvs, pastEnv } from '../env-words'
import type { SessionInfo } from '../session/types'
import { analyze, REPOSITORY, UNKNOWN, type ShellAction } from './shell'
import { copiedTree, gitDirectoryBelow, isGitDirectoryFileName, isGitFileName, joinPath, keyOf, normalizePath, realPathOf, repositoryTop, resolveTarget, rootsOf, within as isWithin, type FileSystem, type Placement, type Roots, type TargetUse } from './roots'

export type Outcome = 'allow' | 'deny' | 'park' | 'hard-deny'

export interface Decision {
  outcome: Outcome
  /** The id of the rule that decided: an allow rule (several joined by `+`), a deny reason, `hard:<item>`. */
  rule: string
  /** What the agent reads with a deny, or with the park of `git-hooks`: a constant of this module; null otherwise. */
  hint: string | null
  /** The paths judged, normalized and in order, without repeats. */
  targets: string[]
}

/** A permission request: Claude Code's tool name and input, or Codex's `commandExecution` / `fileChange`. */
export interface ApprovalRequest {
  tool: string
  input: unknown
}

export interface PolicyContext {
  platform: NodeJS.Platform
  /** The folder a Bash command starts in: the Session's current shell folder (Claude Code keeps `cd` between calls). */
  cwd: string
  /** The environment of the Session's shell: HOME, TMPDIR, APPDATA, XDG_CONFIG_HOME. */
  env: Readonly<Record<string, string | undefined>>
  /** The variables of `env` a command surely gets (AnalyzeContext.known); absent: all of them. */
  known?: ReadonlySet<string> | undefined
  /** The worktrees of the Tickets of the current Wave. */
  worktrees: readonly string[]
  /** The Project's .scratch. */
  scratch: string | null
  /** The Run's folder for temporary files, the Session's TMPDIR. */
  runTemp: string | null
  /** The scratchpad of the Session. */
  scratchpad: string | null
  /** worfy's data folder (WORFY_DATA_DIR). */
  dataDir: string | null
  /** The Harness home. */
  harnessHome: string | null
  /** The Run's own Session (the Orchestrator's): its folder is not another Session's. */
  sessionId: string
  /** The live Sessions; the app's SessionRegistry. */
  sessions: { list(): ReadonlyArray<Pick<SessionInfo, 'sessionId' | 'cwd'>> }
  /** The Project's worktrees with their branches (`git worktree list`); null branch: detached. */
  checkouts: ReadonlyArray<{ path: string; branch: string | null }>
  /** The Project's default branch; `main` is protected as well. */
  defaultBranch: string
  /** The branch a scheduled run started from by its Profile (worfy-polish ticket 430): protected as the default branch is. */
  baseBranch?: string | undefined
  /**
   * The repositories of a scheduled run over several (worfy-polish ticket 342): the checkouts and the default branch of
   * each. A git command is judged by those of the repository its folder is in (repositoryOf): the branches of another
   * one are not its own. Absent: the Project is one repository, the two fields above.
   */
  repositories?: ReadonlyArray<Pick<PolicyContext, 'checkouts' | 'defaultBranch'>>
  /** The folder of such a run, which holds its worktrees and is no repository: where its Session starts. */
  runFolder?: string | undefined
  /**
   * git's `rebase.updateRefs` as the Run read it when it started: true moves every branch a rebase passes, so
   * rebase and pull are allowed only when it is false; null: not read.
   */
  rebaseUpdateRefs: boolean | null
  /**
   * The names of the repository's remotes (`git remote`) as the Run read them when it started: a new branch may
   * not be named like one of them or like a ref under it (`origin/main`); null: not read, and no new branch is
   * allowed.
   */
  remotes: readonly string[] | null
  /**
   * git's `core.hooksPath` as `git config --get core.hooksPath` prints it when the Run starts; null when it is not
   * set. A relative path is read against the top of each worktree, `~/` against HOME. Writes into that folder
   * are never allowed: the next git command runs what is there.
   */
  hooksPath: string | null
  /**
   * Whether the repository has client hooks or programs named in its config, read when the Run starts: true when
   * `core.hooksPath` is set, the common git folder's `hooks/` holds a file not ending in `.sample`, or a config key
   * is `core.fsmonitor` (not true / false), `diff.external`, `core.sshCommand`, `remote.*.uploadpack` or
   * `remote.*.receivepack`, or ends in `.program`, `.command`, `.cmd`, `.driver`, `.textconv`, `.clean`, `.smudge`,
   * `.process` or `.defaultKeyCommand`, compared without case (`git config --list` prints keys in lower case); null
   * when it could not be read. The reads kept while it is not false rely on the Run's git environment (ticket 04):
   * GIT_CONFIG_PARAMETERS turns off `log.showSignature` and `format.pretty`, and GIT_NO_LAZY_FETCH=1 keeps a partial
   * clone from fetching a missing object through `core.sshCommand`. Such a program may run
   * files the agent can edit (husky's `.husky/pre-commit`, lint-staged, `python3 -m nbstripout`), so unless it is
   * false git may only read refs and objects (mayRunHook). A set `hooksPath` counts as true.
   */
  hooksActive: boolean | null
  /**
   * What git reads in each checkout a request touches, by folder: the folder a git command of the request runs
   * in (after its `cd` and `-C`), and each worktree of the Wave. A git command is judged by the facts of its own
   * folder, as `git -C <folder>` read them: a config of the worktree alone (`git config --worktree`, an
   * `includeIf "gitdir:…"`) counts there. A folder git could not read (null), or one missing here, counts as
   * nothing known: hooks not ruled out, no remotes, rebase.updateRefs not read. Writes are kept out of the hooks
   * folder of every core.hooksPath here and above. Absent: every folder has the facts above (the Project's).
   */
  gitFacts?: ReadonlyMap<string, CheckoutGitFacts | null>
  /**
   * The config files git reads in the Project's root, or would read: each file an entry of `git config --list
   * --show-origin` comes from, and each target of `include.path` / `includeIf.*.path`, there or not yet. Writes
   * into them are never approved, as into .git/config: a hooksPath or a program set there runs at the next git
   * command. Absent: none known.
   */
  configFiles?: readonly string[]
  /** The real path of each root recorded when the Run started (roots.ts, recordRoots), by the root's path. */
  recordedRoots: Readonly<Record<string, string>>
  /** The file system; the machine's when absent. */
  fs?: FileSystem
}

/** What git reads in one checkout (PolicyContext.gitFacts); each field as the field of PolicyContext with its name. */
export interface CheckoutGitFacts {
  hooksPath: string | null
  hooksActive: boolean | null
  rebaseUpdateRefs: boolean | null
  remotes: readonly string[] | null
  defaultBranch: string
  /** As PolicyContext.configFiles, for this checkout. */
  configFiles?: readonly string[]
}

/** One action as the rules see it, with each of its targets placed. */
export interface Act {
  /** The program, or for a file tool the tool's name. */
  program: string
  /** Whether it is a file tool (Edit, Write, MultiEdit, NotebookEdit, fileChange). */
  fileTool: boolean
  /** The words after the program; none for a file tool. */
  args: readonly string[]
  git: ShellAction['git']
  /** For git: whether the command is one of the forms of the git allow-list (gitFormOf). */
  gitForm: boolean
  /**
   * For git, why a form of the allow-list parks with its own rule and hint: `git-hooks`, it may run a hook or a
   * program of the config while the repository has them (or may have); `branch-name`, its new branch name is refused.
   */
  gitPark: 'git-hooks' | 'branch-name' | null
  network: boolean
  targets: Target[]
}

export interface Target {
  path: string
  use: TargetUse
  /** UNKNOWN: whatever the program does; REPOSITORY: the repository's own files; folder: where git works. */
  marker: 'unknown' | 'repository' | 'folder' | null
  placement: Placement
}

export interface AllowRule {
  id: string
  describe: string
  /** Whether the action, all of whose targets are inside the roots, is one the rule allows. */
  match(act: Act): boolean
}

const SHELLS = new Set(['sh', 'bash', 'zsh'])
// The programs of the parser's table whose targets say all they do.
const FILE_PROGRAMS = new Set(['rm', 'rmdir', 'mv', 'cp', 'mkdir', 'touch', 'tee', 'mktemp', 'cat', 'ls', 'head', 'tail', 'wc', 'echo', 'printf', 'true', 'false', ':', 'pwd', 'test', '[', 'cd', 'set', 'exit'])
const FILE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'fileChange'])
const QUESTION_TOOLS = new Set(['AskUserQuestion', 'card_ask'])
const COMMAND_TOOLS = new Set(['Bash', 'commandExecution'])

const placed = (act: Act): boolean => act.targets.every((target) => target.marker !== 'unknown')

/** The allow rules, in the order their ids are joined. Each has its tests in auto-approve-policy.test.ts. */
export const ALLOW_RULES: readonly AllowRule[] = [
  {
    id: 'files-inside-roots',
    describe: 'Deletes, writes and reads of the file programs (rm, mv, cp, mkdir, touch, tee, redirections…) inside the roots, without the network',
    match: (act) => !act.fileTool && FILE_PROGRAMS.has(act.program) && act.git === undefined && !act.network && placed(act),
  },
  {
    id: 'shell-script-inside-roots',
    describe: 'An sh / bash / zsh -c script, one line or many, whose every action another rule allows',
    match: (act) => !act.fileTool && SHELLS.has(act.program) && act.targets.length === 0,
  },
  {
    id: 'git-in-wave-worktree',
    describe: 'git in a worktree of the Wave, without push and without deleting a branch',
    match: (act) =>
      act.git !== undefined &&
      act.gitForm &&
      act.git.push === undefined &&
      act.git.branchDelete === undefined &&
      !fetchesFromElsewhere(act) &&
      placed(act) &&
      // The repository is a worktree of the Wave itself, not a repository inside another root.
      act.targets.every((target) => target.marker !== 'repository' || (target.placement.kind === 'is-root' && target.placement.root.kind === 'worktree')),
  },
  {
    id: 'edit-inside-roots',
    describe: 'Edit, Write, MultiEdit, NotebookEdit (Claude Code) and fileChange (Codex) inside the roots',
    match: (act) => act.fileTool && act.targets.length > 0 && placed(act),
  },
]

const NEVER = 'worfy never approves this, in any mode. Do not retry it in another form.'
const HARD_HOME = `${NEVER} It touches the user's secrets or settings in the home folder; leave it to the owner. If a path came from X=$(mktemp -d), put && or || exit 1 after it, so an empty X never reaches the home folder.`
// On macOS mktemp -d makes its folder in the system's temporary folder, not in TMPDIR: outside every root, so the
// form HARD_HOME names is never approved there. This names the one that is.
const HARD_HOME_MACOS = `${NEVER} It touches the user's secrets or settings in the home folder; leave it to the owner. For a folder of temporary files use mkdir -p "$TMPDIR/<name>"; if a path comes from a variable, put && or || exit 1 after the command that sets it, so an empty one never reaches the home folder.`
const HARD_OTHERS = `${NEVER} It changes the work of another Session or worktree, or a branch checked out there or the default branch. Commit only on your Ticket's branch, in its worktree.`
const HARD_REMOTE = `${NEVER} It rewrites or deletes history on a remote, or pushes refs other than your Ticket's branch; leave pushing to the owner.`

/** The hint of each hard-deny rule, by its id after `hard:`. */
export const HARD_HINTS: Readonly<Record<string, string>> = {
  ...Object.fromEntries(['claude-home', 'codex-home', 'ssh', 'gnupg', 'gh-config', 'git-config', 'npmrc', 'shell-rc', 'library', 'appdata'].map((id) => [id, HARD_HOME])),
  'worfy-data': `${NEVER} It changes worfy's own data or settings; leave it to the owner.`,
  'harness-home': `${NEVER} It changes the Harness; leave it to the owner.`,
  ...Object.fromEntries(['other-session', 'other-worktree', 'git-other-branch', 'git-branch-delete-default', 'git-checkout-default-branch', 'git-commit-default-branch', 'git-fetch-default-branch', 'git-ignore-other-worktrees', 'git-worktree-force'].map((id) => [id, HARD_OTHERS])),
  ...Object.fromEntries(['git-force-push', 'git-push-delete', 'git-push-many', 'git-push-default-branch'].map((id) => [id, HARD_REMOTE])),
  'os-settings': `${NEVER} It changes the settings of the OS or of an app; leave it to the owner.`,
  'chmod-outside': `${NEVER} It changes permissions or owners outside the Run's folders. Change them only inside the Ticket's worktree, .scratch, TMPDIR or your scratchpad.`,
  'run-download': `${NEVER} It runs what it downloads. Save the download to a file in your scratchpad and leave running it to the owner.`,
  'send-outside': `${NEVER} It sends a file from outside the Run's folders over the network; leave it to the owner.`,
}

export const HINTS = {
  question: 'No one is here to answer (worfy Autopilot). Decide by the rules of the Project, or write the question into the owner questions of the Ticket and go on.',
  notJudged: 'worfy could not read this command, so it did not approve it. Rewrite it in plain steps: literal paths, no loops, conditions, functions or command substitution, no variables from outside the command; put a longer script into a file in your scratchpad and run the file.',
  symlink: 'A path of this request goes through a symbolic link, which worfy never approves, wherever it leads. Use the real path, inside the Ticket\'s worktree, the Project\'s .scratch, the Run\'s TMPDIR or your scratchpad.',
  gitFiles: 'worfy never approves writing git config, hooks, attributes or submodules (.git/config, .git/hooks, .git/info/attributes, .gitattributes, .gitmodules), nor a copy that brings them along: through them any git command runs a program. Leave this change to the owner.',
  copyUnclear: 'worfy could not look through everything this copies or moves (a folder it cannot read, or more than 10,000 entries), so it did not approve it. Copy smaller folders, or the files by name.',
  wholeRoot: 'This deletes a whole root folder (a worktree, .scratch, TMPDIR or the scratchpad). Delete what is inside it, by literal paths.',
  readOnly: 'This command writes and deletes nothing, and the check that stopped it is Claude Code\'s own, which worfy cannot repeat. Follow the reason Claude Code gave, or rewrite the command with literal paths.',
  noTarget: 'worfy could not find what this request changes, so it did not approve it. Give the full absolute path, as it is: no ~, no relative path, no spaces around it, no \\\\ network or device path.',
  unclearPath: 'worfy could not tell where a path of this request leads (a .. after a folder that does not exist, or a Windows name with a trailing dot or space, a colon or a short ~1 form), so it did not approve it. Give the plain full path.',
  noHome: 'worfy does not know the home folder of this Session, so it approves nothing here.',
  branchName: 'worfy did not approve this new branch name: git or the owner may read it as another ref (a remote or a branch under one, refs/…, HEAD, a pseudo-ref such as ORIG_HEAD or AUTO_MERGE, an option), or the Project\'s remote names are not known. Choose a plain name, such as the Ticket\'s branch with a suffix.',
  gitHooks: 'This Project has git hooks or programs named in its git config (or worfy could not tell), and this git command may run one; they may run files you can edit, so worfy does not approve it. Reading refs and objects (git log without a diff, rev-parse, ls-tree, cat-file -p) stays approved; leave the rest to the owner, or go on without it.',
  // What the agent reads when the policy parks a request in On and the driver has no gate to park it on (a
  // driver without a parker, unattendedCanUseTool): a refusal. With a gate the request waits for the owner
  // (worfy-auto-approve ticket 07, park.ts).
  parkPending: 'Only the owner can approve this request, and no one is here to answer it now (worfy Autopilot). Go on without it, or write what you need into the owner questions of the Ticket.',
  gitTop: 'worfy approves git only in the repository of the Ticket\'s worktree, and a folder on the way to it holds what git takes for another repository (.git, HEAD, commondir, gitdir, or objects with refs). Run git from the worktree top, and leave such files to the owner.',
} as const

// Programs that change the settings of the OS or of apps; `defaults`, `schtasks` and `networksetup` only
// with a subcommand that writes. Exported for the guard of the Harness to compare its lists with
// (test/contract/guard-policy-parity.test.ts).
export const OS_SETTINGS: ReadonlySet<string> = new Set(['sudo', 'su', 'doas', 'launchctl', 'security', 'pfctl', 'socketfilterfw', 'netsh', 'reg', 'crontab'])
export const OS_SETTINGS_SOME: ReadonlySet<string> = new Set(['defaults', 'schtasks', 'networksetup'])
export const DEFAULTS_READS: ReadonlySet<string> = new Set(['read', 'read-type', 'domains', 'find', 'help'])
const CHANGES_OWNER = new Set(['chmod', 'chown', 'chgrp'])
// The wrappers that run a word of theirs, each with its options that take the next word as their value: those of the
// guard (harness/hooks/guard.mjs, pastRunners). test/contract/guard-policy-parity.test.ts compares what the two make of
// them. env, which reads its words its own way, is not here: pastEnv.
const RUNNERS: Readonly<Record<string, RegExp>> = {
  command: /^$/,
  builtin: /^$/,
  nohup: /^$/,
  time: /^(-o|-f|--output|--format)$/,
  exec: /^-a$/,
  nice: /^(-n|--adjustment)$/,
  xargs: /^(-[0oprtx]*[IJLnPsdEaRS]|--(max-args|max-procs|max-chars|delimiter|arg-file))$/,
  timeout: /^(-s|-k|--signal|--kill-after)$/,
  stdbuf: /^-[ioe]$/,
  caffeinate: /^-[tw]$/,
}
// What downloads, and what runs a download it reads: the shells and interpreters of the guard (AREA_SHELLS,
// INTERPRETERS_RUN), those with a version in the name (python3.12) and a few more.
const FETCHES = new Set(['curl', 'wget'])
const POSIX_SHELL = /^(sh|bash|zsh|dash|ksh|mksh|ash|fish|csh|tcsh)$/
const POWERSHELL = /^(pwsh|powershell)$/
// PowerShell's options that take the next word, by any beginning of their names.
const POWERSHELL_VALUED = ['-executionpolicy', '-workingdirectory', '-outputformat', '-inputformat', '-windowstyle', '-version', '-configurationname', '-configurationfile', '-custompipename', '-settingsfile', '-psconsolefile']
// How deep scripts and `find -exec` inside one another are read; what lies deeper waits for the owner, as all find runs does.
const SCRIPT_DEPTH = 3
// The words of a shell that stand before a command in a script; `start` is one of cmd and PowerShell.
const BEFORE_COMMAND = /^([A-Za-z_][A-Za-z0-9_]*=.*|!|\{|if|then|elif|else|while|until|do|start)$/s
const INTERPRETER = /^((node|nodejs|python|pythonw|ruby|perl|php|lua)[\d.]*|deno|bun|tsx|ts-node|py|osascript|rscript|tclsh)$/
const runsInput = (name: string): boolean => POSIX_SHELL.test(name) || POWERSHELL.test(name) || name === 'cmd' || INTERPRETER.test(name)

interface Prepared {
  roots: Roots
  win: boolean
  context: PolicyContext
}

export function judge(request: ApprovalRequest, context: PolicyContext): Decision {
  if (QUESTION_TOOLS.has(request.tool)) return deny('question', HINTS.question, [])
  const decision = judgeRequest(request, prepare(context))
  // Without the home folder its secrets cannot be found: nothing but a hard deny is decided.
  if (homeOf(context) === null && decision.outcome !== 'hard-deny') return deny('no-home', HINTS.noHome, [])
  return decision
}

/**
 * What of git judging `request` needs: `git`, the folders its git commands run in, after their `cd` and `-C`, as
 * the policy will judge them (PolicyContext.gitFacts takes them as keys); `writes`, whether it writes or deletes
 * anything (the hooks folders and config files then count). Neither for a request the policy decides without them:
 * a read-only command, a command it cannot read, a question, an unknown tool.
 */
export function gitNeeds(request: ApprovalRequest, context: PolicyContext): { git: string[]; writes: boolean } {
  if (FILE_TOOLS.has(request.tool)) return { git: [], writes: true }
  const where = commandOf(request, context)
  if (where === null) return { git: [], writes: false }
  const analysis = analyze(where.command, { cwd: where.cwd, env: context.env, known: context.known, platform: context.platform })
  if (!analysis.judged) return { git: [], writes: false }
  return {
    git: [...new Set(analysis.actions.filter((action) => action.git !== undefined).map((action) => action.cwd))],
    writes: analysis.actions.some((action) => action.writes.length > 0 || action.deletes.length > 0),
  }
}

/** The command of a command tool's request and the folder it starts in; null for any other request. */
function commandOf(request: ApprovalRequest, context: PolicyContext): { command: string; cwd: string } | null {
  if (!COMMAND_TOOLS.has(request.tool)) return null
  const input = isRecord(request.input) ? request.input : {}
  const command = input['command']
  const cwd = request.tool === 'commandExecution' && typeof input['cwd'] === 'string' && input['cwd'] !== '' ? input['cwd'] : context.cwd
  return typeof command === 'string' ? { command, cwd } : null
}

function judgeRequest(request: ApprovalRequest, prepared: Prepared): Decision {
  const { context } = prepared
  const input = isRecord(request.input) ? request.input : {}
  if (COMMAND_TOOLS.has(request.tool)) {
    const where = commandOf(request, context)
    if (where === null || where.command.trim() === '') return deny('not-judged', HINTS.notJudged, [])
    return judgeCommand(where.command, where.cwd, prepared)
  }
  if (FILE_TOOLS.has(request.tool)) return judgeFiles(request.tool, input, prepared)
  return { outcome: 'park', rule: 'unknown-tool', hint: null, targets: [] }
}

/** The hint of the hard-deny rule `id` on `platform`: HARD_HINTS, with the home folder's for macOS. */
export function hardHint(id: string, platform: NodeJS.Platform): string {
  const hint = HARD_HINTS[id] ?? NEVER
  return platform === 'darwin' && hint === HARD_HOME ? HARD_HOME_MACOS : hint
}

/** A hard-deny Decision of the rule `id` (a hard category or a rule of this module). */
function hardDeny(id: string, targets: string[], context: PolicyContext): Decision {
  return { outcome: 'hard-deny', rule: `hard:${id}`, hint: hardHint(id, context.platform), targets }
}

function homeOf(context: PolicyContext): string | null {
  const home = context.env['HOME'] ?? (context.platform === 'win32' ? context.env['USERPROFILE'] : undefined)
  return home === undefined || normalizePath(home, context.platform === 'win32') === null ? null : home
}

function prepare(context: PolicyContext): Prepared {
  const win = context.platform === 'win32'
  const same = (a: string, b: string): boolean => samePath(a, b, context.platform)
  const own = context.sessions.list().find((session) => session.sessionId === context.sessionId)?.cwd ?? null
  const others = context.sessions.list().filter((session) => session.sessionId !== context.sessionId).map((session) => session.cwd)
  const otherWorktrees = context.checkouts.map((checkout) => checkout.path).filter((path) => !context.worktrees.some((wt) => same(wt, path)) && !(own !== null && same(own, path)))
  const roots = rootsOf({
    platform: context.platform,
    worktrees: context.worktrees,
    scratch: context.scratch,
    runTemp: context.runTemp,
    scratchpad: context.scratchpad,
    home: homeOf(context),
    xdgConfigHome: context.env['XDG_CONFIG_HOME'] ?? null,
    appData: win ? context.env['APPDATA'] ?? null : null,
    dataDir: context.dataDir,
    harnessHome: context.harnessHome,
    claudeConfigDir: context.env['CLAUDE_CONFIG_DIR'] ?? null,
    codexHome: context.env['CODEX_HOME'] ?? null,
    otherSessions: others,
    otherWorktrees,
    recorded: context.recordedRoots,
    ...(context.fs === undefined ? {} : { fs: context.fs }),
  })
  return { roots, win, context }
}

// --- Commands -------------------------------------------------------------------------------

function judgeCommand(command: string, cwd: string, prepared: Prepared): Decision {
  const { context } = prepared
  const analysis = analyze(command, { cwd, env: context.env, known: context.known, platform: context.platform })
  if (!analysis.judged) return deny('not-judged', HINTS.notJudged, [])
  const actions = analysis.actions
  const acts = actions.map((action) => actOf(action, prepared))
  const targets = targetsOf(acts)
  const hard = hardOfCommand(actions, acts, prepared)
  if (hard !== null) return hardDeny(hard, targets, context)
  const hinted = hintOf(acts, actions, prepared)
  if (hinted !== null) return { ...hinted, targets }
  return allowOrPark(acts, targets)
}

// While the repository has hooks or programs named in its config, git is allowed only to read refs and objects:
// no diff (textconv, diff.external), no filter (clean, smudge), no index (core.fsmonitor), no index write
// (post-index-change) and no ref update (reference-transaction). A revision word reads the index when it holds a
// `:<path>` anywhere (`:a`, `^:a`, `HEAD..:a`), so every word before `--` that is not an option and holds a `:` is
// refused, `<rev>:<path>` too. The forms kept here ran none of hooks, fsmonitor, textconv, clean / smudge,
// diff.external and gpg.program on real git 2.50 (scratchpad kept.sh of review rounds 8 to 10). A signature
// placeholder (`%G`, with a `-`, `+` or space flag) or a named format of `pretty.<name>` runs gpg.program: refused.
// `log.showSignature` and `format.pretty` are set by the Run's GIT_CONFIG_PARAMETERS (ticket 04).
const REF_READS = new Set(['rev-parse', 'merge-base', 'for-each-ref', 'show-ref', 'name-rev', 'branch', 'ls-tree'])
// rev-parse: these options only (`--shared-index-path` reads the index).
const REV_PARSE_OPTIONS = ['--verify', '--quiet', '-q', '--short', '--abbrev-ref', '--symbolic', '--symbolic-full-name', '--show-toplevel', '--show-prefix', '--show-cdup', '--git-dir', '--git-common-dir', '--absolute-git-dir', '--is-inside-work-tree', '--is-inside-git-dir', '--is-bare-repository', '--is-shallow-repository', '--all', '--branches', '--tags', '--remotes']
// log and rev-list: these options only, the valued ones as `--x=v`, or as the next word where git takes it so.
const REVISION_FLAGS = ['--oneline', '--graph', '--decorate', '--no-decorate', '--all', '--reverse', '--first-parent', '--no-merges', '--merges', '--branches', '--tags', '--remotes', '--abbrev-commit', '--date-order', '--topo-order', '--count', '--left-right']
const REVISION_NEXT = ['-n', '--max-count', '--skip', '--author', '--committer', '--since', '--until', '--after', '--before', '--grep']
const REVISION_JOINED = [...REVISION_NEXT, '--format', '--pretty', '--date']
// The built-in formats; git reads no `pretty.<name>` for them.
const BUILTIN_FORMATS = ['oneline', 'short', 'medium', 'full', 'fuller', 'reference', 'raw']

/** Whether a git command of the allow-list may run a client hook or a program its config names. */
function mayRunHook(action: ShellAction): boolean {
  const sub = action.git?.subcommand ?? ''
  const words = subcommandWords(action.args)
  // stash list reads refs/stash; the parser gives every stash a write.
  if (action.writes.length > 0 || action.deletes.length > 0) return !(sub === 'stash' && words.length === 1 && words[0] === 'list')
  if (words.some((word) => /%[-+ ]?G/.test(word) || /signature/i.test(word))) return true
  const end = words.indexOf('--')
  const before = end < 0 ? words : words.slice(0, end)
  if (before.some((word) => !word.startsWith('-') && word.includes(':'))) return true
  if (sub === 'rev-parse') return !before.every((word) => !word.startsWith('-') || REV_PARSE_OPTIONS.includes(word) || /^--short=\d+$/.test(word))
  if (sub === 'log' || sub === 'rev-list') return !revisionReadOnly(words, sub === 'log')
  if (sub === 'cat-file') return !words.every((word) => !word.startsWith('-') || ['-p', '-t', '-s', '-e'].includes(word))
  return !REF_READS.has(sub)
}

/** Whether the words of log or rev-list ask for no diff: listed options only; paths after `--` for log. */
function revisionReadOnly(words: readonly string[], paths: boolean): boolean {
  for (let i = 0; i < words.length; i++) {
    const word = words[i] ?? ''
    if (word === '--') return paths
    if (!word.startsWith('-') || /^-\d+$/.test(word) || REVISION_FLAGS.includes(word)) continue
    if (REVISION_NEXT.includes(word)) {
      i++
      if ((words[i] ?? '-').startsWith('-')) return false
      continue
    }
    const eq = word.indexOf('=')
    const option = word.slice(0, eq)
    if (eq < 0 || !REVISION_JOINED.includes(option)) return false
    // A format without `%` is a name: a built-in one, or one the config defines.
    const value = word.slice(eq + 1)
    const custom = value.includes('%') || value.startsWith('format:') || value.startsWith('tformat:')
    if ((option === '--format' || option === '--pretty') && !custom && !BUILTIN_FORMATS.includes(value)) return false
  }
  return true
}

/** The git facts of the checkout at `folder` (PolicyContext.gitFacts); the context's own without that map. */
function gitFactsAt(folder: string, context: PolicyContext): CheckoutGitFacts {
  if (context.gitFacts === undefined) return context
  return context.gitFacts.get(folder) ?? { hooksPath: null, hooksActive: null, rebaseUpdateRefs: null, remotes: null, defaultBranch: context.defaultBranch }
}

function actOf(action: ShellAction, outer: Prepared): Act {
  // A git command is judged by the facts of the checkout it runs in.
  const prepared = action.git === undefined ? outer : { ...outer, context: { ...outer.context, ...gitFactsAt(action.cwd, outer.context) } }
  const { roots, win } = prepared
  const targets: Target[] = []
  const add = (path: string, use: TargetUse): void => {
    if (path === UNKNOWN) {
      targets.push({ path, use, marker: 'unknown', placement: { kind: 'outside' } })
      return
    }
    if (path === REPOSITORY) {
      const top = repositoryTop(action.cwd, roots)
      const where = top ?? normalizePath(action.cwd, win) ?? action.cwd
      targets.push({ path: where, use, marker: 'repository', placement: top === null ? { kind: 'outside' } : resolveTarget(top, roots, use === 'delete' ? 'write' : use) })
      return
    }
    targets.push({ path: normalizePath(path, win) ?? path, use, marker: null, placement: resolveTarget(path, roots, use) })
  }
  for (const path of action.reads) add(path, 'read')
  for (const path of action.writes) add(path, 'write')
  for (const path of action.deletes) add(path, 'delete')
  // git works in its folder: a link on the way there is a link on every path it touches.
  if (action.git !== undefined) targets.push({ path: normalizePath(action.cwd, win) ?? action.cwd, use: 'read', marker: 'folder', placement: resolveTarget(action.cwd, roots, 'read') })
  const result = action.git === undefined ? null : gitFormOf(action, prepared)
  const form = result === 'branch-name' ? null : result
  // The paths a form of the allow-list names are placed and checked as any file write.
  for (const { word, use } of form ?? []) add(normalizePath(word, win) === null ? `${action.cwd}${win ? '\\' : '/'}${word}` : word, use)
  // A set core.hooksPath is a hook folder in use, whatever hooksActive says.
  const active = prepared.context.hooksActive !== false || prepared.context.hooksPath !== null
  const hooks = form !== null && active && mayRunHook(action)
  const gitPark = result === 'branch-name' ? 'branch-name' : hooks ? 'git-hooks' : null
  return { program: action.program, fileTool: false, args: action.args, git: action.git, gitForm: form !== null && !hooks, gitPark, network: action.network, targets }
}

function targetsOf(acts: Act[]): string[] {
  return [...new Set(acts.flatMap((act) => act.targets.filter((target) => target.marker !== 'unknown').map((target) => target.path)))]
}

function programName(program: string): string {
  const base = program.split(/[\\/]/).at(-1) ?? program
  return base.toLowerCase().replace(/\.exe$/, '')
}

/** One program a command runs: itself, the one behind its wrapper, or one of the script it gives a shell. */
interface ProgramRun {
  name: string
  args: readonly string[]
  /** A wrapper (RUNNERS, `find -exec`) runs it: it may get more words than are written here. */
  wrapped: boolean
}

/**
 * `words` past the wrappers that run the next word, with their options and values, assignments and numbers (`nice -n 5`,
 * `env -u X A=1`); `words` itself when there is none, [] when what env runs cannot be told.
 */
function pastRunners(words: readonly string[]): readonly string[] {
  let rest = words
  for (;;) {
    const runner = programName(rest[0] ?? '')
    if (runner === 'env') {
      rest = pastEnv(rest.slice(1)) ?? []
      continue
    }
    const valued = Object.hasOwn(RUNNERS, runner) ? RUNNERS[runner] : undefined
    if (valued === undefined) return rest
    rest = rest.slice(1)
    while (rest[0] !== undefined && (rest[0].startsWith('-') || /^[A-Za-z_][A-Za-z0-9_]*=/.test(rest[0]) || /^\d+(\.\d+)?[smhd]?$/.test(rest[0]))) rest = rest.slice(valued.test(rest[0]) ? 2 : 1)
  }
}

/**
 * The programs the command `words` runs. A word that is only an argument is none: `grep sudo docs`, `node
 * scripts/security`. `parsed`: the parser read the script of sh, bash and zsh already, as actions of their own; only what
 * downloads in it counts here, as it leaves by the shell's output (`bash -c "curl …" | sh`).
 */
function programRuns(words: readonly string[], parsed = false, depth = 0): ProgramRun[] {
  const past = pastRunners(words)
  const [program, ...args] = past
  if (program === undefined) return []
  const name = programName(program)
  const wrapped = past !== words
  const own = { name, args, wrapped }
  if (name === 'find') {
    if (depth >= SCRIPT_DEPTH) return [own]
    const given = args.flatMap((word, n) => (/^-(exec|ok)(dir)?$/.test(word) ? [args.slice(n + 1)] : []))
    // The words of a find inside this one are among `args`: each -exec is read once, here.
    const run = given.flatMap((each) => (programName(pastRunners(each)[0] ?? '') === 'find' ? [] : programRuns(each, false, depth + 1)))
    return [own, ...run.map((each) => ({ ...each, wrapped: true }))]
  }
  if (depth >= SCRIPT_DEPTH) return [own]
  const script = scriptOf(name, args).flatMap((line) => programRuns(line, false, depth + 1))
  return [own, ...(parsed && !wrapped && SHELLS.has(name) ? script.filter((run) => FETCHES.has(run.name)) : script)]
}

/** The commands of the script a shell gets with `-c`, PowerShell's `-Command` or `cmd /c`, each as its words. */
function scriptOf(name: string, args: readonly string[]): string[][] {
  if (name === 'cmd') {
    const at = args.findIndex((word) => /^\/\/?[ck]$/i.test(word))
    return at < 0 ? [] : commandLines(args.slice(at + 1))
  }
  if (POWERSHELL.test(name)) {
    const names = (word: string, options: readonly string[]): boolean => word.length > 1 && options.some((option) => option.startsWith(word.toLowerCase()))
    for (let i = 0; i < args.length; i++) {
      // Windows takes "/" for "-" before an option too.
      const word = (args[i] ?? '').replace(/^\/\/?(?=[a-z]+$)/i, '-')
      // The first word that is no option: the file of -File or of pwsh, or the command of powershell.
      if (!word.startsWith('-')) return commandLines(args.slice(i))
      if (names(word, ['-command'])) return commandLines(args.slice(i + 1))
      if (/^-ec$/i.test(word) || names(word, ['-encodedcommand'])) return commandLines([Buffer.from(args[i + 1] ?? '', 'base64').toString('utf16le')])
      // -i is -Interactive, which takes none.
      if (!/^-in?$/i.test(word) && (names(word, POWERSHELL_VALUED) || /^-(ep|wd)$/i.test(word))) i++
    }
    return []
  }
  if (!POSIX_SHELL.test(name)) return []
  for (let i = 0; /^[-+]./.test(args[i] ?? '') && args[i] !== '--'; i++) {
    if (/^-[A-Za-z]*c[A-Za-z]*$/.test(args[i] ?? '')) return commandLines(args.slice(i + 1, i + 2))
    if (/^([-+][A-Za-z]*[oO]|--rcfile|--init-file)$/.test(args[i] ?? '')) i++
  }
  return []
}

/** The simple commands of a script given as `words`; one word is read as text, in which quotes keep a text whole, also inside a word. */
function commandLines(words: readonly string[]): string[][] {
  const tokens = words.length === 1 ? ((words[0] ?? '').match(/[;&|\n()]+|(?:'[^']*'|"(?:[^"\\]|\\.)*"|[^\s;&|()'"])+/g) ?? []) : words
  const lines: string[][] = [[]]
  for (const token of tokens) {
    const line = lines.at(-1) ?? []
    if (/^[;&|\n()]+$/.test(token)) lines.push([])
    else if (line.length > 0 || !BEFORE_COMMAND.test(token)) line.push(words.length === 1 ? token.replace(/'([^']*)'|"((?:[^"\\]|\\.)*)"/g, '$1$2') : token)
  }
  return lines
}

/** Whether `run` changes the settings of the OS or of an app; behind a wrapper a program that also reads them counts as such whatever it does. */
function changesSettings({ name, args, wrapped }: ProgramRun): boolean {
  if (OS_SETTINGS.has(name)) return true
  if (!OS_SETTINGS_SOME.has(name)) return false
  const first = args[0] ?? ''
  const reads = name === 'defaults' ? DEFAULTS_READS.has(first) : name === 'schtasks' ? /^[/-]query$/i.test(first) : /^-(list|get|print|help|version)/i.test(first)
  return wrapped || !reads
}

function hardOfCommand(actions: ShellAction[], acts: Act[], prepared: Prepared): string | null {
  for (const act of acts) {
    for (const target of act.targets) if (target.placement.kind === 'hard') return target.placement.category
  }
  const runs = actions.map((action) => bothEnvs([action.program, ...action.args]).flatMap((words) => programRuns(words, true)))
  // What was downloaded, read by a shell or an interpreter, directly or through a pipe; whatever else reads it is for the
  // owner. A push downloads nothing.
  const carries = new Set<number>()
  for (const [n, action] of actions.entries()) {
    const from = action.stdinFrom
    const fed = from !== null && carries.has(from)
    if (fed || (action.network && action.git?.push === undefined) || runs[n]?.some((run) => FETCHES.has(run.name))) carries.add(n)
    if (fed && runs[n]?.some((run) => runsInput(run.name))) return 'run-download'
  }
  for (const [n, action] of actions.entries()) {
    const act = acts[n] as Act
    const name = programName(action.program)
    if (runs[n]?.some(changesSettings)) return 'os-settings'
    if (CHANGES_OWNER.has(name) && changesOwnerOutside(action, prepared)) return 'chmod-outside'
    if (action.network && act.targets.some((target) => target.use === 'read' && target.marker === null && !isInside(target.placement))) return 'send-outside'
    const git = gitHard(action, prepared)
    if (git !== null) return git
  }
  return null
}

const isInside = (placement: Placement): boolean => placement.kind === 'inside' || placement.kind === 'is-root'

/** chmod / chown / chgrp: every word that is no option may be a path (the mode or owner too); one outside the roots. */
function changesOwnerOutside(action: ShellAction, prepared: Prepared): boolean {
  const words = action.args.filter((word) => !word.startsWith('-'))
  if (words.length === 0) return true
  return words.some((word) => {
    const absolute = normalizePath(word, prepared.win) ?? joinPath(normalizePath(action.cwd, prepared.win) ?? action.cwd, word, prepared.win)
    return !isInside(resolveTarget(absolute, prepared.roots, 'write'))
  })
}

const branchName = (ref: string): string => ref.replace(/^refs\/heads\//, '')

/** The words after git's subcommand (the global options and `-C <folder>` skipped, as shell.ts does). */
function subcommandWords(args: readonly string[]): string[] {
  let i = 0
  while (i < args.length && (args[i] ?? '').startsWith('-')) i += args[i] === '-C' ? 2 : 1
  return args.slice(i + 1)
}

/**
 * The operands of `words`, with the values of the options in `valued` (`-b x`, `-bx`, `--onto x`) apart. After
 * `--` come paths (checkout), or for `pastDashes` more operands: git drops the `--` of switch, branch, rebase,
 * fetch, pull and worktree add (`git switch -- x` switches to x).
 */
function operandsOf(words: readonly string[], valued: { short: string; long: readonly string[] }, pastDashes: boolean): { operands: string[]; values: Map<string, string[]> } {
  const operands: string[] = []
  const values = new Map<string, string[]>()
  const add = (name: string, value: string): void => {
    values.set(name, [...(values.get(name) ?? []), value])
  }
  for (let i = 0; i < words.length; i++) {
    const word = words[i] ?? ''
    if (word === '--') {
      if (pastDashes) operands.push(...words.slice(i + 1))
      break
    }
    if (word.startsWith('--')) {
      const [name = '', value] = word.slice(2).split(/=(.*)/s)
      // git takes any unambiguous prefix of a long option; with `=` it can only be one that takes a value.
      const prefixed = valued.long.filter((each) => name !== '' && each.startsWith(name))
      const long = valued.long.includes(name) ? name : value !== undefined && prefixed.length === 1 ? prefixed[0] : undefined
      if (long !== undefined) add(long, value ?? words[++i] ?? '')
      else if (value === undefined) add(name, '')
      continue
    }
    if (word.startsWith('-') && word !== '-') {
      // A cluster of short flags; a valued one takes the rest of the word or the next word.
      for (let k = 1; k < word.length; k++) {
        const letter = word[k] ?? ''
        if (!valued.short.includes(letter)) {
          add(letter, '')
          continue
        }
        add(letter, word.length > k + 1 ? word.slice(k + 1) : words[++i] ?? '')
        break
      }
      continue
    }
    operands.push(word)
  }
  return { operands, values }
}

/**
 * The branch a repository's worktree is on: read from its HEAD (`.git` a folder, or a file naming the
 * git folder); null when detached; undefined when it cannot be read.
 */
function currentBranch(top: string, roots: Roots, win: boolean, caseless: boolean): string | null | undefined {
  const dotGit = joinPath(top, '.git', win)
  const kind = roots.fs.lstat(dotGit)
  let gitDir: string | null = kind === 'dir' ? dotGit : null
  if (kind === 'file') {
    const named = /^gitdir:[ \t]*(.+?)[ \t\r]*$/m.exec(roots.fs.readFile(dotGit) ?? '')?.[1]
    if (named !== undefined) gitDir = normalizePath(named, win) ?? joinPath(top, named, win)
  }
  const headPath = gitDir === null ? null : joinPath(gitDir, 'HEAD', win)
  // A HEAD that is a link reads as its target's content (a SHA): the branch is not known.
  if (headPath === null || roots.fs.lstat(headPath) !== 'file') return undefined
  const head = roots.fs.readFile(headPath)
  if (head === null) return undefined
  const ref = /^ref:[ \t]*(\S+)\s*$/.exec(head)?.[1]
  // A ref outside refs/heads/ (in any case where loose refs are files without case) is no known branch.
  if (ref !== undefined) return (caseless ? /^refs\/heads\//i : /^refs\/heads\//).test(ref) ? ref.slice('refs/heads/'.length) : undefined
  return /^[0-9a-f]{40,64}\s*$/.test(head) ? null : undefined
}

// Subcommands that commit onto the current branch or move it.
const MOVES_CURRENT = new Set(['commit', 'merge', 'rebase', 'cherry-pick', 'revert', 'reset', 'am', 'pull'])
const CHECKOUT_VALUED = { short: 'bBcC', long: ['orphan', 'conflict', 'pathspec-from-file', 'create', 'force-create'] } as const
const WORKTREE_ADD_VALUED = { short: 'bB', long: ['reason', 'orphan'] } as const
const FETCH_VALUED = { short: 'jo', long: ['depth', 'deepen', 'shallow-since', 'shallow-exclude', 'jobs', 'negotiation-tip', 'server-option', 'refmap', 'recurse-submodules-default', 'upload-pack'] } as const
const REBASE_VALUED = { short: 'sX', long: ['onto', 'strategy', 'strategy-option', 'exec'] } as const

/** Where a fetch or pull refspec writes (`src:dst`, `+src:dst`); null when it writes no local ref. */
/** Where a fetch refspec stores what it fetches, as written; null when it stores nothing (`src`, `src:`). */
function fetchDestination(spec: string): string | null {
  const at = spec.indexOf(':')
  return at < 0 || spec.slice(at + 1) === '' ? null : spec.slice(at + 1)
}

/** The destinations of a fetch or pull: those of its refspecs and of its `--refmap` values. */
function fetchDestinations(words: readonly string[]): string[] {
  const { operands, values } = operandsOf(words, FETCH_VALUED, true)
  return [...operands.slice(1), ...(values.get('refmap') ?? [])].map(fetchDestination).filter((each): each is string => each !== null)
}

/** A remote-tracking ref: the one kind of destination a fetch may write. In any case: on Linux it is no branch either way. */
const isRemoteTracking = (ref: string): boolean => /^refs\/remotes\//i.test(ref)

/**
 * fetch / pull from what is no configured remote name (a URL, an scp-like `host:path`, a path), or into a
 * destination outside refs/remotes/: git expands `x`, `heads/x` and `refs/HEADS/x` to a branch.
 */
function fetchesFromElsewhere(act: Act): boolean {
  const sub = act.git?.subcommand
  if (sub !== 'fetch' && sub !== 'pull') return false
  const words = subcommandWords(act.args)
  const remote = operandsOf(words, FETCH_VALUED, true).operands[0]
  if (remote !== undefined && (/[:\\/]/.test(remote) || remote.startsWith('.') || remote.startsWith('~'))) return true
  return fetchDestinations(words).some((destination) => !isRemoteTracking(destination))
}

/**
 * The checkouts and the default branch of the repository whose checkout has its top at `top`: the context's own for a
 * Project of one. For a top that is none's, the checkouts and the default branches of all.
 */
function repositoryOf(top: string | null, { context }: Prepared): { checkouts: PolicyContext['checkouts']; defaults: readonly string[] } {
  const own = context.repositories?.find(({ checkouts }) => top !== null && checkouts.some((checkout) => samePath(checkout.path, top, context.platform)))
  if (own !== undefined) return { checkouts: own.checkouts, defaults: [own.defaultBranch] }
  return { checkouts: context.checkouts, defaults: [context.defaultBranch, ...(context.repositories ?? []).map(({ defaultBranch }) => defaultBranch)] }
}

function gitHard(action: ShellAction, prepared: Prepared): string | null {
  const facts = action.git
  if (facts === undefined) return null
  const { context, roots, win } = prepared
  // Loose refs are files: on macOS and Windows `MAIN` is `main`, and on macOS an accent is one however it is written.
  const caseless = win || context.platform === 'darwin'
  const sameBranch = (a: string, b: string): boolean => keyOf(a, caseless, context.platform) === keyOf(b, caseless, context.platform)
  const top = repositoryTop(action.cwd, roots)
  const { checkouts, defaults } = repositoryOf(top, prepared)
  const protectedBranch = (branch: string): boolean => [...defaults, 'main', ...(context.baseBranch === undefined ? [] : [context.baseBranch])].some((each) => sameBranch(branch, each))
  const ofRun = (path: string): boolean => context.worktrees.some((wt) => samePath(wt, path, context.platform))
  const elsewhere = (path: string): boolean => !ofRun(path) && !(top !== null && samePath(path, top, context.platform))
  // The branch a fetch, pull or push destination names: git expands `heads/x` and `refs/heads/x` to x.
  const destinationBranch = (ref: string): string => ref.replace(caseless ? /^(refs\/)?heads\//i : /^(refs\/)?heads\//, '')
  const otherBranch = (branch: string): boolean => checkouts.some((checkout) => checkout.branch !== null && sameBranch(branchName(checkout.branch), branch) && elsewhere(checkout.path))
  // A name git cannot resolve here (`-`, `@{-1}`, a glob) may be the default branch.
  const unknownName = (branch: string): boolean => branch === '' || branch === '-' || branch.startsWith('@{') || /[*?]/.test(branch)
  const judgeBranch = (branch: string, defaultRule: string): string | null => {
    if (unknownName(branch) || protectedBranch(branch)) return defaultRule
    return otherBranch(branch) ? 'git-other-branch' : null
  }
  const firstOf = (branches: readonly string[], defaultRule: string): string | null => {
    for (const branch of branches) {
      const rule = judgeBranch(branchName(branch), defaultRule)
      if (rule !== null) return rule
    }
    return null
  }
  if (facts.branchDelete !== undefined) {
    const rule = firstOf(facts.branchDelete.branches, 'git-branch-delete-default')
    if (rule !== null) return rule
  }
  const words = subcommandWords(action.args)
  const sub = facts.subcommand ?? ''
  if (sub === 'checkout' || sub === 'switch') {
    // git refuses a branch checked out in another worktree unless told to ignore that.
    if (words.some((word) => word.length > 9 && '--ignore-other-worktrees'.startsWith(word))) return 'git-ignore-other-worktrees'
    const { operands, values } = operandsOf(words, CHECKOUT_VALUED, sub === 'switch')
    const created = ['b', 'B', 'c', 'C', 'orphan', 'create', 'force-create'].flatMap((name) => values.get(name) ?? [])
    // --track origin/x makes and checks out x.
    const tracked = values.has('t') || values.has('track') ? operands.map((word) => word.slice(word.indexOf('/') + 1)) : []
    // `checkout <tree> -- <paths>` restores files and `--detach` leaves every branch: neither switches one. With
    // nothing after `--`, checkout switches.
    const dashes = words.indexOf('--')
    // A later `--no-detach` (or a prefix of it) takes `--detach` back.
    const detached = values.has('detach') && !words.some((word) => word.startsWith('--no-d'))
    const switches = !detached && !(sub === 'checkout' && dashes >= 0 && dashes < words.length - 1)
    const rule = firstOf(created.length > 0 ? created : switches ? [...operands, ...tracked] : [], 'git-checkout-default-branch')
    if (rule !== null) return rule
  }
  if (sub === 'worktree' && words[0] === 'add') {
    const { operands, values } = operandsOf(words.slice(1), WORKTREE_ADD_VALUED, true)
    if (values.has('f') || values.has('force')) return 'git-worktree-force'
    const created = [...(values.get('b') ?? []), ...(values.get('B') ?? [])]
    // Without a branch given, git takes the one named after the folder.
    const named = operands[1] ?? (values.has('detach') ? undefined : (operands[0] ?? '').split(/[\\/]/).at(-1))
    const rule = firstOf(created.length > 0 ? created : named === undefined || values.has('detach') ? [] : [named], 'git-checkout-default-branch')
    if (rule !== null) return rule
  }
  if (sub === 'branch' && facts.branchDelete === undefined) {
    // `git branch -f x <commit>` moves x; any branch named here is judged.
    // `git branch -u <upstream> x` sets x's upstream in the shared config: the owner's next pull moves x.
    const rule = firstOf(operandsOf(words, { short: 'u', long: ['set-upstream-to'] }, true).operands.slice(0, 1), 'git-checkout-default-branch')
    if (rule !== null) return rule
  }
  if (sub === 'tag' && !words.some((word) => /^-[A-Za-z]*[dlv]/.test(word) || ['--delete', '--list', '--verify'].includes(word))) {
    // A tag named like a branch comes first when git resolves the name: `git merge main` takes the tag.
    const rule = firstOf(operandsOf(words, { short: 'm', long: ['message', 'cleanup'] }, true).operands.slice(0, 1), 'git-checkout-default-branch')
    if (rule !== null) return rule
  }
  if (sub === 'fetch' || sub === 'pull') {
    const destinations = fetchDestinations(words).filter((each) => !isRemoteTracking(each)).map(destinationBranch)
    const rule = firstOf(destinations, 'git-fetch-default-branch')
    if (rule !== null) return rule
  }
  if (sub === 'rebase') {
    // `git rebase <upstream> <branch>` checks out <branch> first.
    const rule = firstOf(operandsOf(words, REBASE_VALUED, true).operands.slice(1, 2), 'git-commit-default-branch')
    if (rule !== null) return rule
  }
  if (top !== null && (MOVES_CURRENT.has(sub) || (sub === 'stash' && (words[0] === 'pop' || words[0] === 'apply')))) {
    const current = currentBranch(top, roots, win, caseless)
    if (current === undefined) return 'git-commit-default-branch'
    if (current !== null) {
      const rule = judgeBranch(current, 'git-commit-default-branch')
      if (rule !== null) return rule
    }
  }
  const push = facts.push
  if (push === undefined) return null
  if (push.force) return 'git-force-push'
  if (push.delete) return 'git-push-delete'
  // --all and --mirror push the default branch too; --tags and --follow-tags are not told apart from them.
  if (push.many) return 'git-push-many'
  const current = top === null ? null : checkouts.find((checkout) => samePath(checkout.path, top, context.platform))?.branch ?? null
  const destinations = push.refspecs.length === 0 ? [null] : push.refspecs.map((spec) => {
    const at = spec.indexOf(':')
    // `src:` with no destination pushes src to its own name.
    const destination = at < 0 ? spec : spec.slice(at + 1) === '' ? spec.slice(0, at) : spec.slice(at + 1)
    return destination === 'HEAD' || destination === '@' || destination === '' ? null : destinationBranch(destination)
  })
  // The folder of a run over several repositories, which `cd api; git push` leaves from when the `cd` fails: with no
  // repository there a push that names no branch is the owner's to judge, not one of an unknown branch. Any other folder
  // without a `.git` may hold what is not seen here, a bare repository or a clone this command makes.
  const here = top === null && context.runFolder !== undefined ? roots.fs.realpath(action.cwd) : null
  const inRunFolder = here !== null && here === roots.fs.realpath(context.runFolder ?? '')
  for (const destination of destinations) {
    if (destination === null && inRunFolder) continue
    // A push of the current branch whose name is not known may reach the default branch.
    const branch = destination ?? (current === null ? null : branchName(current))
    if (branch === null || /[*?]/.test(branch) || protectedBranch(branch)) return 'git-push-default-branch'
    if (otherBranch(branch)) return 'git-other-branch'
  }
  return null
}

function samePath(a: string, b: string, platform: NodeJS.Platform): boolean {
  const win = platform === 'win32'
  const x = normalizePath(a, win)
  const y = normalizePath(b, win)
  return x !== null && y !== null && keyOf(x, win, platform) === keyOf(y, win, platform)
}

/** A component `.git`, `.gitattributes` or `.gitmodules`: git config, hooks, attributes, submodules. */
function touchesGitFiles(path: string): boolean {
  return path.split(/[\\/]/).some(isGitFileName)
}

/**
 * Whether the repository git opens from the folder `cwd` is the worktree's own: no folder on the way up to the
 * top holds what git takes for a git directory, the top is one of the checkouts, and its .git is the main
 * checkout's folder or a file naming `<checkout>/.git/worktrees/<name>`. True when there is no repository.
 */
function ownRepository(cwd: string, prepared: Prepared): boolean {
  const { roots, win } = prepared
  const top = repositoryTop(cwd, roots)
  if (top === null) return true
  const { checkouts } = repositoryOf(top, prepared)
  if (gitDirectoryBelow(cwd, top, roots) || !checkouts.some((checkout) => samePath(checkout.path, top, prepared.context.platform))) return false
  const entry = joinPath(top, '.git', win)
  const kind = roots.fs.lstat(entry)
  if (kind === 'dir') return true
  if (kind !== 'file') return false
  const named = /^gitdir: ([^\r\n]+)/.exec(roots.fs.readFile(entry) ?? '')?.[1]?.trim()
  if (named === undefined) return false
  // git 2.48 may write it relative to the worktree (worktree.useRelativePaths).
  const gitdir = normalizePath(named, win) ?? joinPath(top, named, win)
  return checkouts.some((checkout) => samePath(joinPath(checkout.path, '.git/worktrees', win), joinPath(gitdir, '..', win), prepared.context.platform))
}

/**
 * The folders `~/` of an include path or of core.hooksPath may name, as git takes its home: HOME when it is set; on Windows without it,
 * where Git for Windows looks next — HOMEDRIVE with HOMEPATH, then USERPROFILE — both, since it takes the first
 * that exists.
 */
export function includeHomes(env: Readonly<Record<string, string | undefined>>, platform: NodeJS.Platform = process.platform): string[] {
  const home = env['HOME']
  // An empty HOME is a home too: git writes `~/x` as `/x` then.
  if (home !== undefined) return [home]
  if (platform !== 'win32') return []
  const homes: string[] = []
  const drive = env['HOMEDRIVE']
  const path = env['HOMEPATH']
  if (drive !== undefined && drive !== '' && path !== undefined && path !== '') homes.push(`${drive}${path}`)
  const profile = env['USERPROFILE']
  if (profile !== undefined && profile !== '' && !homes.includes(profile)) homes.push(profile)
  return homes
}

/**
 * What core.hooksPath guards, each path written and real: `folders`, the hooks folder (an absolute one, or a
 * relative one under each worktree and checkout), with everything inside; `parents`, the folders between it and the
 * nearest top above it, themselves only: moving or replacing one puts another hooks folder in place.
 */
function hooksAreas(prepared: Prepared): { folders: string[]; parents: string[] } {
  const { context } = prepared
  const checkouts = [...(context.gitFacts?.values() ?? [])]
  // The config files git reads count as a hooks folder: absolute, so each is guarded where it is.
  const values = new Set([
    context.hooksPath,
    ...checkouts.map((facts) => facts?.hooksPath ?? null),
    ...(context.configFiles ?? []),
    ...checkouts.flatMap((facts) => facts?.configFiles ?? []),
  ])
  const areas = [...values].filter((value) => value !== null).map((value) => hooksAreasOf(value, prepared))
  return { folders: areas.flatMap((area) => area.folders), parents: areas.flatMap((area) => area.parents) }
}

/**
 * hooksAreas of the one core.hooksPath `value`. `~/` is read from each home git may take (includeHomes: on Windows
 * without HOME, HOMEDRIVE+HOMEPATH and USERPROFILE); with none, it stays a relative path.
 */
function hooksAreasOf(value: string, prepared: Prepared): { folders: string[]; parents: string[] } {
  const { context, roots, win } = prepared
  const homes = value.startsWith('~/') ? includeHomes(context.env, win ? 'win32' : context.platform) : []
  const paths = homes.length > 0 ? homes.map((home) => `${home}${value.slice(1)}`) : [value]
  const tops = [...context.worktrees, ...context.checkouts.map((checkout) => checkout.path)].map((top) => normalizePath(top, win) ?? top)
  const nearest = (folder: string): string | undefined =>
    tops.filter((top) => within(folder, top, prepared) && !within(top, folder, prepared)).sort((a, b) => b.length - a.length)[0]
  const pairs = paths.flatMap((path) => {
    const absolute = normalizePath(path, win)
    return absolute === null ? tops.map((top) => [joinPath(top, path, win), top] as const) : [[absolute, nearest(absolute)] as const]
  })
  const both = (folder: string): string[] => [folder, realPathOf(folder, roots) ?? folder]
  const parents: string[] = []
  for (const [folder, top] of pairs) {
    if (top === undefined) continue
    for (let up = joinPath(folder, '..', win); !within(top, up, prepared); up = joinPath(up, '..', win)) parents.push(...both(up))
  }
  return { folders: pairs.flatMap(([folder]) => both(folder)), parents }
}

/** Whether `a` and `b` are one path; without case on macOS and Windows. */
function samePlace(a: string, b: string, prepared: Prepared): boolean {
  return within(a, b, prepared) && within(b, a, prepared)
}

/** Whether `path` is `folder` or lies below it; without case on macOS and Windows. */
function within(path: string, folder: string, prepared: Prepared): boolean {
  const { platform } = prepared.context
  return isWithin(path, folder, prepared.win || platform === 'darwin', platform)
}

function hintOf(acts: Act[], actions: ShellAction[] | null, prepared: Prepared): Omit<Decision, 'targets'> | null {
  for (const act of acts) {
    for (const target of act.targets) if (target.placement.kind === 'symlink-on-path') return deny('symlink-on-path', HINTS.symlink)
  }
  for (const act of acts) {
    for (const target of act.targets) if (target.placement.kind === 'not-judged') return deny('not-judged', HINTS.unclearPath)
  }
  for (const [n, act] of acts.entries()) {
    // git opens the repository its search finds first from its folder: that must be the worktree's own.
    const action = actions?.[n]
    const inRoot = act.targets.some((target) => target.marker === 'folder' && isInside(target.placement))
    if (action !== undefined && act.git !== undefined && inRoot && !ownRepository(action.cwd, prepared)) return deny('not-judged', HINTS.gitTop)
  }
  const hooks = hooksAreas(prepared)
  for (const [n, act] of acts.entries()) {
    // cp names its sources by their last component in a folder it copies into.
    const copies = actions?.[n]?.program === 'cp'
    for (const target of act.targets) {
      if (target.marker === 'unknown' || target.marker === 'repository') continue
      if (target.use === 'read' && !copies) continue
      // The written form, and the system's (a Windows short name such as GIT~1 is `.git` on disk).
      const real = realPathOf(target.path, prepared.roots)
      const forms = real === null ? [target.path] : [target.path, real]
      // Besides the git files: a file that makes its folder a git directory, and the hooks of core.hooksPath.
      const named = forms.some((path) => touchesGitFiles(path) || isGitDirectoryFileName(path.split(/[\\/]/).at(-1) ?? ''))
      const guarded = (path: string): boolean => hooks.folders.some((folder) => within(path, folder, prepared)) || hooks.parents.some((parent) => samePlace(path, parent, prepared))
      if (named || (target.use !== 'read' && forms.some(guarded))) return deny('git-files', HINTS.gitFiles)
    }
  }
  for (const act of acts) {
    // git clean removes what is inside its folder, not the folder.
    const clean = act.git?.subcommand === 'clean'
    for (const target of act.targets) {
      if (target.placement.kind !== 'is-root') continue
      if ((target.use === 'delete' && !clean) || (act.fileTool && target.use === 'write')) return deny('whole-root', HINTS.wholeRoot)
    }
  }
  for (const [n, act] of acts.entries()) {
    // A folder copied or moved brings along what is inside it: .gitattributes too.
    const program = actions?.[n]?.program
    const moves = program === 'mv' || act.git?.subcommand === 'mv'
    if ((program !== 'cp' && !moves) || !act.targets.every((target) => isInside(target.placement))) continue
    const follows = program === 'cp' && copyFollowsLinks(act.args, prepared.context.platform)
    for (const target of act.targets) {
      if (target.use === 'write' || target.marker !== null) continue
      const tree = copiedTree(target.path, prepared.roots, follows)
      if (tree === 'git-files') return deny('git-files', HINTS.gitFiles)
      if (tree === 'unclear') return deny('copy-unclear', HINTS.copyUnclear)
    }
  }
  const changes = acts.some((act) => act.git !== undefined || act.targets.some((target) => target.use !== 'read'))
  if (actions !== null && !changes && acts.every((act) => act.targets.every((target) => isInside(target.placement)))) return deny('read-only', HINTS.readOnly)
  return null
}

/**
 * Whether cp follows the links inside what it copies: `-L` or `--dereference` (the parser takes no shorter
 * form), and on macOS `-r` too (BSD cp makes it `-RL`). Only options before `--` count. A later `-P` is not
 * looked at: following is assumed.
 */
function copyFollowsLinks(args: readonly string[], platform: NodeJS.Platform): boolean {
  const end = args.indexOf('--')
  return (end < 0 ? args : args.slice(0, end)).some((word) =>
    word === '--dereference' || (/^-[A-Za-z]+$/.test(word) && (word.includes('L') || (platform === 'darwin' && word.includes('r')))))
}

/** The option words a form of the git allow-list takes: `flags` alone, `valued` with the next word. */
interface FormSpec {
  flags?: readonly string[]
  valued?: readonly string[]
}

/** A command's words read by a form: its options, its operands, and the words after `--` (null: no `--`). */
interface Form {
  options: string[]
  operands: string[]
  paths: string[] | null
}

/**
 * `words` read by `spec` when every option is spelled exactly as listed (a cluster of listed short options too,
 * `-am`, a valued one only last); null for any other option word, an abbreviation, a `--x=v`, or a `--` where
 * `dashes` is false.
 */
function exactForm(words: readonly string[], spec: FormSpec, dashes = false): Form | null {
  const flags = spec.flags ?? []
  const valued = spec.valued ?? []
  const options: string[] = []
  const operands: string[] = []
  for (let i = 0; i < words.length; i++) {
    const word = words[i] ?? ''
    if (word === '--') return dashes ? { options, operands, paths: words.slice(i + 1) } : null
    if (!word.startsWith('-') || word === '-') operands.push(word)
    else if (flags.includes(word)) options.push(word)
    else if (valued.includes(word)) {
      if (i + 1 >= words.length) return null
      options.push(word)
      i++
    } else {
      // Anything else is read as a cluster of listed short options; a long or unknown one fails here.
      const letters = [...word.slice(1)]
      for (const [n, letter] of letters.entries()) {
        const option = `-${letter}`
        if (flags.includes(option)) options.push(option)
        else if (valued.includes(option) && n === letters.length - 1 && i + 1 < words.length) {
          options.push(option)
          i++
        } else return null
      }
    }
  }
  return { options, operands, paths: null }
}

const only = (form: Form, option: string): boolean => form.options.length > 0 && form.options.every((each) => each === option)

/** A path a form of the git allow-list names, as written, and what the form does to it. */
interface GitPath {
  word: string
  use: TargetUse
}

/**
 * The git allow-list (review round 5): the paths the command names when it is one of these forms, every option
 * spelled in full from the form's own list; null for any other git command. Five rounds each found a new spelling
 * in git's option grammar that moved a protected branch. A read (the parser gives no write or delete) stays
 * allowed as before. The hard rules judge separately. Round 6: the paths of add, rm, mv, restore and
 * checkout -- go through the checks of a file write, with no pathspec magic or glob; a new branch name is
 * checked by newBranchAllowed.
 */
function gitFormOf(action: ShellAction, prepared: Prepared): GitPath[] | 'branch-name' | null {
  if (action.writes.length === 0 && action.deletes.length === 0) return []
  const { context } = prepared
  const words = subcommandWords(action.args)
  const sub = action.git?.subcommand
  const noColon = (form: Form): boolean => form.operands.every((word) => !word.includes(':'))
  const named = (form: Form | null, use: TargetUse): GitPath[] | null => (form === null ? null : pathsOf([...form.operands, ...(form.paths ?? [])], use))
  const allowed = (yes: boolean): GitPath[] | null => (yes ? [] : null)
  // A form with a new branch: 'branch-name' when only the name is refused.
  const creates = (yes: boolean, name: string): GitPath[] | 'branch-name' | null => (!yes ? null : newBranchAllowed(name, prepared) ? [] : 'branch-name')
  switch (sub) {
    case 'add':
      return named(exactForm(words, { flags: ['-A', '--all', '-u', '--update'] }, true), 'write')
    case 'rm':
      return named(exactForm(words, { flags: ['-r', '--cached', '-q', '--quiet'] }, true), 'write')
    case 'mv': {
      // The sources leave (and a folder brings what is inside it along); the last word is where they go.
      const sources = named(exactForm(words, {}, true), 'delete')
      return sources === null || sources.length === 0 ? sources : [...sources.slice(0, -1), { word: sources.at(-1)?.word ?? '', use: 'write' }]
    }
    case 'restore':
      return named(exactForm(words, { flags: ['--staged', '--worktree', '-W'] }, true), 'write')
    case 'commit': {
      const form = exactForm(words, { flags: ['-a', '--all', '--amend', '--no-edit', '--allow-empty'], valued: ['-m', '--message'] })
      return allowed(form !== null && form.operands.length === 0)
    }
    case 'fetch': {
      const form = exactForm(words, { flags: ['--prune', '--tags', '--no-tags', '--quiet'] })
      return allowed(form !== null && noColon(form))
    }
    case 'pull': {
      // pull.rebase in the config makes any pull a rebase.
      const form = exactForm(words, { flags: ['--rebase', '--ff-only', '--no-rebase'] })
      return allowed(context.rebaseUpdateRefs === false && form !== null && form.operands.length <= 2 && noColon(form))
    }
    case 'checkout':
    case 'switch': {
      if (sub === 'checkout') {
        // `checkout [<rev>] -- <paths>` restores files. From a revision only files that exist here: a folder or a
        // new name may bring the revision's .gitattributes along.
        const restore = exactForm(words, {}, true)
        if (restore?.paths != null) {
          const paths = pathsOf(restore.paths, 'write')
          if (restore.operands.length > 1 || paths === null || paths.length === 0) return null
          return restore.operands.length === 0 || paths.every((path) => existingFile(path.word, action, prepared)) ? paths : null
        }
      }
      const option = sub === 'switch' ? '-c' : '-b'
      const form = exactForm(words, { valued: [option] })
      if (form === null) return null
      if (form.options.length === 1) return creates(form.operands.length <= 1, words[words.indexOf(option) + 1] ?? '')
      return allowed(form.options.length === 0 && form.operands.length === 1 && ownBranch(form.operands[0] ?? '', action, prepared))
    }
    case 'rebase': {
      const form = exactForm(words, { flags: ['--abort', '--skip', '--autostash'] })
      if (context.rebaseUpdateRefs !== false || form === null) return null
      if (form.operands.length === 0) return allowed(form.options.length === 1 && (form.options[0] === '--abort' || form.options[0] === '--skip'))
      return allowed(form.operands.length === 1 && form.options.every((each) => each === '--autostash'))
    }
    case 'merge': {
      const form = exactForm(words, { flags: ['--ff-only', '--no-ff', '--no-edit', '--abort'] })
      if (form === null) return null
      return allowed(form.operands.length === 0 ? only(form, '--abort') : form.operands.length === 1 && !form.options.includes('--abort'))
    }
    case 'cherry-pick':
    case 'revert': {
      const form = exactForm(words, { flags: ['--abort'] })
      if (form === null) return null
      return allowed(form.operands.length === 0 ? only(form, '--abort') : form.options.length === 0)
    }
    case 'reset': {
      const form = exactForm(words, { flags: ['--soft', '--mixed', '--hard'] })
      return allowed(form !== null && form.options.length <= 1 && form.operands.length <= 1)
    }
    case 'stash':
      // refs/stash is shared by every worktree: pop, apply, drop and clear take the owner's entries, and a push
      // shifts them (the owner's next `stash pop` takes the agent's). Work is set aside in a WIP commit.
      return allowed(words.length === 1 && (words[0] === 'list' || words[0] === 'show'))
    case 'branch':
      return creates(words.length === 1, words[0] ?? '')
    default:
      return null
  }
}

/** `words` as paths with `use`; null when one is pathspec magic (`:/`, `:(top)`, `:!x`) or a glob git expands itself. */
function pathsOf(words: readonly string[], use: TargetUse): GitPath[] | null {
  return words.every((word) => !word.startsWith(':') && !/[*?[]/.test(word)) ? words.map((word) => ({ word, use })) : null
}

/** Whether the path `word` of git's command is a file that exists, not a folder or a link. */
function existingFile(word: string, action: ShellAction, prepared: Prepared): boolean {
  const { roots, win } = prepared
  const path = normalizePath(word, win) ?? joinPath(normalizePath(action.cwd, win) ?? action.cwd, word, win)
  return roots.fs.lstat(path) === 'file'
}

/**
 * Whether `name` may be the name of a new branch: none that git or the owner may read as another ref. A name
 * under a remote (`origin/main`) shadows the remote-tracking ref: the owner's `merge --ff-only origin/main` takes
 * the agent's branch. Also no ref path (refs/, heads/, tags/, remotes/), no remote name, no pseudo-ref of git
 * (PSEUDO_REFS, *_HEAD) or @, no option.
 * Without case on macOS and Windows; without the remote names, none.
 */
// git's pseudo-refs besides those ending in _HEAD (ORIG_HEAD, FETCH_HEAD, MERGE_HEAD, CHERRY_PICK_HEAD, REVERT_HEAD,
// REBASE_HEAD, BISECT_HEAD), which newBranchAllowed refuses by the ending.
const PSEUDO_REFS = ['HEAD', 'AUTO_MERGE', 'MERGE_AUTOSTASH', 'BISECT_EXPECTED_REV', 'NOTES_MERGE_REF', 'NOTES_MERGE_PARTIAL']

function newBranchAllowed(name: string, prepared: Prepared): boolean {
  const { context, win } = prepared
  if (context.remotes === null || name.startsWith('-') || name === '@') return false
  const caseless = win || context.platform === 'darwin'
  const key = (text: string): string => (caseless ? text.toLowerCase() : text)
  const n = key(name)
  // git's pseudo-refs are read before a branch of the same name.
  if (PSEUDO_REFS.some((ref) => n === key(ref)) || n.endsWith(key('_HEAD')) || ['refs/', 'heads/', 'tags/', 'remotes/'].some((prefix) => n.startsWith(prefix))) return false
  return context.remotes.every((remote) => n !== key(remote) && !n.startsWith(`${key(remote)}/`))
}

/** Whether `name` is the branch checked out in the action's own worktree. */
function ownBranch(name: string, action: ShellAction, prepared: Prepared): boolean {
  const { context, roots, win } = prepared
  const top = repositoryTop(action.cwd, roots)
  const own = top === null ? undefined : context.checkouts.find((checkout) => samePath(checkout.path, top, context.platform))?.branch
  if (own === undefined || own === null) return false
  const caseless = win || context.platform === 'darwin'
  return caseless ? branchName(own).toLowerCase() === name.toLowerCase() : branchName(own) === name
}

function allowOrPark(acts: Act[], targets: string[]): Decision {
  const inside = acts.every((act) => act.targets.every((target) => target.marker !== 'unknown' && isInside(target.placement)))
  if (inside) {
    const used: string[] = []
    const all = acts.every((act) => {
      const rule = ALLOW_RULES.find((each) => each.match(act))
      if (rule !== undefined && !used.includes(rule.id)) used.push(rule.id)
      return rule !== undefined
    })
    if (all && used.length > 0) {
      const ordered = ALLOW_RULES.map((rule) => rule.id).filter((id) => used.includes(id))
      return { outcome: 'allow', rule: ordered.join('+'), hint: null, targets }
    }
    // Allowed but for the hooks the repository has, or for a new branch name: park, and say why.
    const reason = acts.find((act) => act.gitPark !== null)?.gitPark
    const only = acts.every((act) => ALLOW_RULES.some((rule) => rule.match(act.gitPark === null ? act : { ...act, gitForm: true })))
    if (reason != null && only) return { outcome: 'park', rule: reason, hint: reason === 'git-hooks' ? HINTS.gitHooks : HINTS.branchName, targets }
  }
  return { outcome: 'park', rule: 'outside-roots', hint: null, targets }
}

// --- File tools -----------------------------------------------------------------------------

/**
 * The path of a file tool as the tool opens it, still raw (`..` kept for resolveTarget); null when it is
 * not absolute as given: Claude Code trims spaces and expands `~`, which this does not repeat. Windows: a
 * path rooted without a drive (`\Users\x`, `/x`) is on the drive of `cwd`; `\\?\C:\x` is `C:\x`; any
 * other `\\` path (a share, a device) is null.
 */
function toolPath(path: string, cwd: string, win: boolean): string | null {
  if (path === '' || path !== path.trim()) return null
  if (!win) return path.startsWith('/') ? path : null
  const verbatim = /^\\\\\?\\([A-Za-z]:\\.*)$/s.exec(path)?.[1]
  if (verbatim !== undefined) return verbatim
  if (/^[\\/]{2}/.test(path)) return null
  if (/^[\\/]/.test(path)) {
    const drive = normalizePath(cwd, win)?.slice(0, 2)
    return drive === undefined ? null : `${drive}${path}`
  }
  return /^[A-Za-z]:[\\/]/.test(path) ? path : null
}

function judgeFiles(tool: string, input: Record<string, unknown>, prepared: Prepared): Decision {
  const { context, roots, win } = prepared
  const given: string[] = []
  if (tool === 'fileChange') {
    const changes = Array.isArray(input['changes']) ? input['changes'] : []
    for (const change of changes) if (isRecord(change) && typeof change['path'] === 'string') given.push(change['path'])
    if (given.length !== changes.length) return deny('not-judged', HINTS.noTarget, [])
  } else {
    const path = tool === 'NotebookEdit' ? input['notebook_path'] : input['file_path']
    if (typeof path === 'string') given.push(path)
  }
  const raw = given.map((path) => toolPath(path, context.cwd, win))
  if (raw.length === 0 || raw.some((path) => path === null || normalizePath(path, win) === null)) return deny('not-judged', HINTS.noTarget, [])
  const act: Act = {
    program: tool,
    fileTool: true,
    args: [],
    gitForm: false,
    gitPark: null,
    git: undefined,
    network: false,
    // The raw path is judged (a `..` after a link goes up from the link's target); the folded one is reported.
    targets: (raw as string[]).map((path) => ({ path: normalizePath(path, win) ?? path, use: 'write' as const, marker: null, placement: resolveTarget(path, roots, 'write') })),
  }
  const targets = targetsOf([act])
  const hard = act.targets.find((target) => target.placement.kind === 'hard')
  if (hard !== undefined && hard.placement.kind === 'hard') return hardDeny(hard.placement.category, targets, prepared.context)
  const hinted = hintOf([act], null, prepared)
  if (hinted !== null) return { ...hinted, targets }
  return allowOrPark([act], targets)
}

// --- Helpers --------------------------------------------------------------------------------

function deny(rule: string, hint: string): Omit<Decision, 'targets'>
function deny(rule: string, hint: string, targets: string[]): Decision
function deny(rule: string, hint: string, targets?: string[]): Decision | Omit<Decision, 'targets'> {
  return targets === undefined ? { outcome: 'deny', rule, hint } : { outcome: 'deny', rule, hint, targets }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
