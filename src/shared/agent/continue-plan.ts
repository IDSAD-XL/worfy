// The plan of a retry after a temporary API error (worfy-retry ticket 03): how long to pause before
// each retry, when to stop retrying, which actions of the failed turn reached outside the Session,
// and the text the Orchestrator gets instead of its original message.
//
// Pure: no timers, no clock, no randomness of its own. The caller passes the attempt number and a
// random number, keeps the count of attempts and resets it after a turn that ends without an error
// (worfy-retry tickets 04 and 06).
//
// The rule for external actions (spec, Q9 (a)) is safe by default:
// - The turn is never sent again: the retry is a new message that asks the model to continue, and
//   it names what the turn already did outside the Session, so the model checks before it repeats.
// - An action that has a `tool_use` but no `tool_result` (the turn broke off while a push or a merge
//   was running) may or may not have happened: no retry (`in-flight`).
// - Local is what this module knows to be local; everything else may reach outside. A tool not in
//   LOCAL_TOOLS is external; an MCP tool of a server other than worfy's is external; a worfy MCP tool
//   must be classified here before it builds (WORFY_CANVAS_TOOLS, WORFY_BROWSER_TOOLS). A shell command
//   is external when it writes through git, gh, an HTTP client, ssh or a package registry, local when
//   every part of it is a known local program, and unclassified otherwise: an unclassified command
//   without a result refuses the retry like an external one, and with a result it keeps the text from
//   saying that nothing reached outside.
// Only the turn's own calls count (`parentToolUseId` null). A call inside a Subagent belongs to the
// Subagent: when the Agent call itself has its result, the Subagent goes on (or ended) on its own,
// and continuing the Orchestrator's turn does not repeat it; when it has none, the Agent call is the
// action in flight.
//
// The text names an action by worfy's own summary — program, subcommand and a short target such as
// a branch or a PR number — never by text the model wrote (a commit message, an Agent's description):
// the continuation is a message in the user's place, and the model's own words must not come back
// to it as instructions.
import { BROWSER_SERVER_NAME, type BrowserToolName } from '../browser/tools'
import { CANVAS_SERVER_NAME, type CanvasToolName } from '../canvas/tools'
import type { AgentEvent } from './events'
import type { TransientError, TurnFailure } from './turn-failure'

/**
 * The pause before each retry, by attempt (spec, Q3 (a)): 1, 5, 15, 30, 60 minutes, about 1 h 50 min
 * in all — an outage of the API is usually shorter than two hours, and a night run that gave up after
 * 20 minutes loses the night. Each pause is spread by JITTER so that several Sessions refused at once
 * do not come back at the same second.
 */
export const RETRY_DELAYS_MS: readonly number[] = [1, 5, 15, 30, 60].map((minutes) => minutes * 60_000)
/** Retries in a row before the caller gives up (`cap`); a turn that ends without an error resets the count. */
export const MAX_RETRIES = RETRY_DELAYS_MS.length
/** The spread of a pause: ±20 % of it. */
export const JITTER = 0.2

/**
 * The pause before retry `attempt` (1…MAX_RETRIES), spread by `random` in [0, 1): 0 gives the pause
 * less 20 %, 0.5 the pause itself, a number near 1 the pause plus 20 %.
 */
export function retryDelay(attempt: number, random: number): number {
  if (!Number.isInteger(attempt) || attempt < 1 || attempt > MAX_RETRIES) throw new RangeError(`retry attempt ${attempt} is not 1…${MAX_RETRIES}`)
  if (!(random >= 0 && random < 1)) throw new RangeError(`random ${random} is not in [0, 1)`)
  const base = RETRY_DELAYS_MS[attempt - 1] as number
  return Math.round(base * (1 - JITTER + 2 * JITTER * random))
}

/** One call of a turn that changed, or may have changed, something outside the Session. */
export interface ExternalAction {
  toolUseId: string
  /** The tool's name: `Bash`, `Agent`, `mcp__worfy-canvas__create_card`, … */
  tool: string
  /** worfy's own short summary of the call: `git push origin main`, `gh pr merge 12`, `Agent`. */
  description: string
  /** The call has its `tool_result`: it ran (successfully or not). False: it may or may not have run. */
  done: boolean
  /** True: the call is known to reach outside. False: a shell command worfy could not classify; it may. */
  known: boolean
}

/** Tools that run a command line: Claude Code's Bash and PowerShell (on Windows), Codex's `commandExecution`. */
const SHELL_TOOLS: ReadonlySet<string> = new Set(['Bash', 'PowerShell', 'commandExecution'])
/** Tools that start work which goes on outside the turn: a Subagent (`Agent`; `Task` before 2.1.222), a workflow script. */
const AGENT_TOOLS: ReadonlySet<string> = new Set(['Agent', 'Task', 'Workflow'])
/** A message to another agent. */
const SEND_TOOL = 'SendMessage'
/**
 * Tools that act only on this machine or only read: files, search, the task list, reading the web,
 * questions to the person. Every tool not here (and not a shell, an Agent or an MCP tool) is external.
 */
const LOCAL_TOOLS: ReadonlySet<string> = new Set([
  'Read',
  'Write',
  'Edit',
  'MultiEdit',
  'NotebookEdit',
  'NotebookRead',
  'Glob',
  'Grep',
  'LS',
  'TodoWrite',
  'TaskCreate',
  'TaskUpdate',
  'TaskGet',
  'TaskList',
  'TaskOutput',
  'BashOutput',
  'WebFetch',
  'WebSearch',
  'ToolSearch',
  'Skill',
  'AskUserQuestion',
  'EnterPlanMode',
  'ExitPlanMode',
  // Codex's file edit, its web search and its look at an image file (src/main/vendors/codex/items.ts).
  'fileChange',
  'webSearch',
  'imageView',
])

/** Which tools of worfy's canvas MCP server change something (src/main/mcp/canvas-server.ts). */
const WORFY_CANVAS_TOOLS: Record<CanvasToolName, boolean> = {
  list_nodes: false,
  create_card: true,
  create_note: true,
  update_node: true,
  move_node: true,
  resize_node: true,
  hide_node: true,
  link_card: true,
  autopilot_start: true,
  // It writes the Profile once the owner accepts (worfy-profile-proposal ticket 02).
  profile_propose: true,
}
/** Which tools of worfy's Browser MCP server change something (src/main/mcp/browser-server.ts). */
const WORFY_BROWSER_TOOLS: Record<BrowserToolName, boolean> = {
  browser_list: false,
  browser_open: true,
  browser_navigate: true,
  browser_click: true,
  browser_type: true,
  browser_screenshot: false,
  browser_read: false,
  browser_console: false,
  browser_network: false,
}
const WORFY_MCP_TOOLS: ReadonlyMap<string, Readonly<Record<string, boolean>>> = new Map<string, Readonly<Record<string, boolean>>>([
  [CANVAS_SERVER_NAME, WORFY_CANVAS_TOOLS],
  [BROWSER_SERVER_NAME, WORFY_BROWSER_TOOLS],
])

/**
 * git subcommands that make a commit, move a branch or reach the remote: the ticket's list (commit,
 * push, merge, rebase, reset, tag) and the ones that make a commit or a merge the same way.
 */
const GIT_EXTERNAL: ReadonlySet<string> = new Set(['commit', 'push', 'merge', 'rebase', 'reset', 'tag', 'pull', 'cherry-pick', 'revert', 'am'])
/** git subcommands whose summary keeps their targets (a remote, a branch, a commit); the others carry a message. */
const GIT_TARGETED: ReadonlySet<string> = new Set(['push', 'merge', 'rebase', 'reset', 'pull', 'cherry-pick', 'revert'])
/**
 * git subcommands that only read, or only stage files in this repository (`add`): nothing leaves the
 * machine and no branch moves. Every subcommand that is neither here, nor in GIT_EXTERNAL, nor a read
 * form of GIT_READ_FORMS — `switch -C`, `branch -f`, `update-ref`, `send-email`, `svn dcommit`, an
 * alias — is unclassified.
 */
const GIT_READ: ReadonlySet<string> = new Set([
  'status', 'diff', 'log', 'show', 'fetch', 'ls-files', 'ls-tree', 'ls-remote', 'rev-parse', 'rev-list', 'describe',
  'blame', 'annotate', 'grep', 'shortlog', 'cat-file', 'show-ref', 'for-each-ref', 'name-rev', 'merge-base', 'diff-tree',
  'diff-index', 'diff-files', 'whatchanged', 'check-ignore', 'check-attr', 'var', 'count-objects', 'help', 'version',
  'range-diff', 'cherry', 'show-branch', 'verify-commit', 'verify-tag', 'add',
])
/** The words of a git command that are not options. */
const positionals = (args: readonly string[]): string[] => args.filter((arg) => !arg.startsWith('-'))
/** Options of `git branch` and `git tag` that list rather than create. */
const GIT_LIST_OPTIONS = /^(?:-l|--list|--contains|--no-contains|--merged|--no-merged|--points-at|-n\d*)(?:=|$)/
const GIT_BRANCH_WRITE = /^-[a-zA-Z]*[dDmMcCfut][a-zA-Z]*$|^--(?:delete|move|copy|force|set-upstream-to|unset-upstream|edit-description|track|create-reflog)(?:=|$)/
const GIT_TAG_WRITE = /^-[a-zA-Z]*[asufdmFe][a-zA-Z]*$|^--(?:annotate|sign|local-user|force|delete|message|file|edit|create-reflog)(?:=|$)/
/** git subcommands that change something in some forms and only read in others: the read forms. */
const GIT_READ_FORMS: Readonly<Record<string, (args: readonly string[]) => boolean>> = {
  branch: (args) => !args.some((arg) => GIT_BRANCH_WRITE.test(arg)) && (positionals(args).length === 0 || args.some((arg) => GIT_LIST_OPTIONS.test(arg))),
  config: (args) => {
    if (args.some((arg) => /^(?:--(?:unset|unset-all|add|replace-all|edit|rename-section|remove-section)|-e)$/.test(arg))) return false
    const [first, ...more] = positionals(args)
    // `git config get` and `git config list` (git 2.46) read; `set`, `unset`, … write.
    if (first === 'get' || first === 'list') return true
    return args.some((arg) => /^(?:--get|--get-all|--get-regexp|--get-urlmatch|--list|-l)$/.test(arg)) || (first !== undefined && more.length === 0)
  },
  remote: (args) => {
    const [first] = positionals(args)
    return first === undefined || first === 'show' || first === 'get-url'
  },
  worktree: (args) => positionals(args)[0] === 'list',
  stash: (args) => ['list', 'show'].includes(positionals(args)[0] ?? ''),
  reflog: (args) => !['expire', 'delete'].includes(positionals(args)[0] ?? ''),
}
/** git options before the subcommand that take the next word as their value (`git -C <path> push`). */
const GIT_VALUE_OPTIONS: ReadonlySet<string> = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env'])
/**
 * `git -c` keys whose value is a program git runs (`core.sshCommand`, `core.pager`, `alias.x=!…`) or a
 * file of more config (`include.path`): a read command under one of them may run anything.
 */
const GIT_PROGRAM_CONFIG = /^(?:alias\.[^=]*=\s*!|pager\.|protocol\.|[^=]*\.(?:fsmonitor|sshcommand|pager|editor|askpass|hookspath|path|textconv|command|program|helper|driver|clean|smudge|process|external|gitproxy|uploadpack|receivepack|packobjectshook)(?:=|$))/i
/** Long options of git's read commands that run a program; git reads a long option by any prefix. */
const GIT_PROGRAM_OPTIONS: readonly string[] = ['upload-pack', 'receive-pack', 'exec', 'open-files-in-pager']
/** gh commands that only read or act on this machine; every other `gh <group> <verb>` counts as external. */
export const GH_READ_GROUPS: ReadonlySet<string> = new Set(['search', 'status', 'browse', 'help', 'version', 'completion'])
export const GH_READ_VERBS: ReadonlySet<string> = new Set(['view', 'list', 'status', 'checks', 'diff', 'checkout', 'watch', 'download'])
/**
 * `gh api`'s options as this module reads them. Short options combine as pflag reads them (`-iX POST`,
 * `-iXPUT`, `-X=POST`, `-if a=b`); an option in none of the lists makes the command unclassified.
 */
const GH_API_SHORT_FLAGS: ReadonlySet<string> = new Set(['i', 'h'])
const GH_API_SHORT_VALUE: ReadonlySet<string> = new Set([...'XfFHpqt'])
const GH_API_LONG_FLAGS: ReadonlySet<string> = new Set(['--include', '--paginate', '--slurp', '--silent', '--verbose', '--help'])
const GH_API_LONG_VALUE: ReadonlySet<string> = new Set(['--method', '--field', '--raw-field', '--input', '--header', '--jq', '--template', '--hostname', '--preview', '--cache'])
/** `gh api` options that name a field: without -X, gh then sends a POST, as with `--input`. */
const GH_API_FIELDS: ReadonlySet<string> = new Set(['-f', '-F', '--field', '--raw-field'])
/** HTTP methods that only read. */
export const READ_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD'])
/**
 * curl's options as this module reads them. A short option takes a value when its letter is in
 * CURL_SHORT_VALUE (`-X POST`, `-XPOST`, `-sX POST`, `-sdx`); an option in neither list, or `-K` (a
 * config file of more options), makes the command unclassified.
 */
const CURL_SHORT_FLAGS: ReadonlySet<string> = new Set([...'fsSLvIiGkNnqO#0123456'])
const CURL_SHORT_VALUE: ReadonlySet<string> = new Set([...'XdFToHAuebcwmxrCYyzEKU'])
const CURL_LONG_FLAGS: ReadonlySet<string> = new Set([
  '--silent', '--show-error', '--fail', '--fail-with-body', '--location', '--location-trusted', '--verbose', '--include',
  '--head', '--get', '--insecure', '--compressed', '--http1.1', '--http2', '--progress-bar', '--globoff',
  '--no-progress-meter', '--remote-name', '--no-buffer', '--ipv4', '--ipv6', '--no-keepalive',
])
const CURL_LONG_VALUE: ReadonlySet<string> = new Set([
  '--request', '--data', '--data-raw', '--data-binary', '--data-urlencode', '--data-ascii', '--json', '--form',
  '--form-string', '--upload-file', '--config', '--output', '--output-dir', '--header', '--user-agent', '--user',
  '--referer', '--cookie', '--cookie-jar', '--write-out', '--max-time', '--connect-timeout', '--retry', '--retry-delay',
  '--retry-max-time', '--proxy', '--url', '--cacert', '--cert', '--key', '--resolve', '--limit-rate', '--oauth2-bearer',
  '--range',
])
/** curl options (by their long name or letter) that send a body: curl then sends POST, or PUT for an upload. */
const CURL_BODY: ReadonlySet<string> = new Set(['-d', '--data', '--data-raw', '--data-binary', '--data-urlencode', '--data-ascii', '--json', '-F', '--form', '--form-string'])
/**
 * wget's options as this module reads them. Short options combine (`-qO-`); a long option is read by
 * any unambiguous prefix, as GNU getopt does (`--post-d=x`). An option in none of the lists makes the
 * command unclassified: `-e`/`--execute` and `--config` (wgetrc commands) and `--use-askpass` (a program)
 * are left out on purpose.
 */
const WGET_SHORT_FLAGS: ReadonlySet<string> = new Set([...'qvSNcrkKpmxbFHLEd46hV'])
const WGET_SHORT_VALUE: ReadonlySet<string> = new Set([...'OoaPUtTwlARDIXiBnQ'])
const WGET_LONG_FLAGS: ReadonlySet<string> = new Set([
  'quiet', 'verbose', 'no-verbose', 'server-response', 'timestamping', 'continue', 'recursive', 'no-parent', 'mirror',
  'page-requisites', 'convert-links', 'adjust-extension', 'no-check-certificate', 'spider', 'show-progress', 'no-clobber',
  'content-disposition', 'retry-connrefused', 'random-wait', 'keep-session-cookies', 'no-cookies', 'inet4-only',
  'inet6-only', 'no-proxy', 'debug', 'help', 'version', 'background', 'no-host-directories', 'no-directories',
  'delete-after', 'auth-no-challenge', 'https-only', 'ignore-case', 'force-directories', 'span-hosts', 'relative',
  'force-html', 'backup-converted', 'no-config', 'trust-server-names', 'no-cache', 'no-dns-cache', 'ignore-length',
  'no-netrc',
])
const WGET_LONG_VALUE: ReadonlySet<string> = new Set([
  'method', 'post-data', 'post-file', 'body-data', 'body-file', 'header', 'user-agent', 'output-document', 'output-file',
  'append-output', 'tries', 'timeout', 'wait', 'waitretry', 'directory-prefix', 'level', 'user', 'password', 'http-user',
  'http-password', 'input-file', 'progress', 'max-redirect', 'limit-rate', 'accept', 'reject', 'domains',
  'exclude-domains', 'include-directories', 'exclude-directories', 'save-cookies', 'load-cookies', 'referer',
  'compression', 'ca-certificate', 'ca-directory', 'certificate', 'private-key', 'cut-dirs', 'read-timeout',
  'connect-timeout', 'dns-timeout', 'quota', 'base', 'restrict-file-names', 'secure-protocol', 'bind-address',
])
const WGET_LONG_NAMES: readonly string[] = [...WGET_LONG_FLAGS, ...WGET_LONG_VALUE]
/** wget options that send a body: wget then sends POST. */
const WGET_BODY: ReadonlySet<string> = new Set(['post-data', 'post-file', 'body-data', 'body-file'])
/** PowerShell's HTTP cmdlets and their aliases. */
const PS_HTTP: ReadonlySet<string> = new Set(['invoke-webrequest', 'invoke-restmethod', 'iwr', 'irm'])
/**
 * The parameters of Invoke-WebRequest and Invoke-RestMethod (PowerShell 5.1 and 7, with the common
 * ones): true when the parameter takes a value. Any other parameter makes the command unclassified.
 */
const PS_HTTP_PARAMETERS: ReadonlyMap<string, boolean> = new Map([
  ...[
    'uri', 'method', 'custommethod', 'body', 'infile', 'form', 'outfile', 'headers', 'contenttype', 'useragent', 'timeoutsec',
    'credential', 'sessionvariable', 'websession', 'maximumredirection', 'maximumretrycount', 'retryintervalsec', 'proxy',
    'proxycredential', 'statuscodevariable', 'responseheadersvariable', 'maximumfollowrellink', 'authentication', 'token',
    'sslprotocol', 'transferencoding', 'httpversion', 'certificatethumbprint', 'certificate', 'connectiontimeoutseconds',
    'operationtimeoutseconds', 'unixsocket', 'erroraction', 'warningaction', 'informationaction', 'errorvariable',
    'warningvariable', 'informationvariable', 'outvariable', 'outbuffer', 'pipelinevariable', 'progressaction',
  ].map((name): [string, boolean] => [name, true]),
  ...[
    'usebasicparsing', 'usedefaultcredentials', 'skipcertificatecheck', 'passthru', 'resume', 'skipheadervalidation',
    'skiphttperrorcheck', 'followrellink', 'noproxy', 'proxyusedefaultcredentials', 'allowunencryptedauthentication',
    'disablekeepalive', 'preserveauthorizationonredirect', 'allowinsecureredirect', 'preservehttpmethodonredirect',
    'verbose', 'debug',
  ].map((name): [string, boolean] => [name, false]),
])
const PS_HTTP_NAMES: readonly string[] = [...PS_HTTP_PARAMETERS.keys()]
/** Their aliases, which PowerShell reads only in full. */
const PS_HTTP_ALIASES: ReadonlyMap<string, string> = new Map([
  ['cm', 'custommethod'], ['ea', 'erroraction'], ['wa', 'warningaction'], ['infa', 'informationaction'], ['ev', 'errorvariable'],
  ['wv', 'warningvariable'], ['iv', 'informationvariable'], ['ov', 'outvariable'], ['ob', 'outbuffer'], ['pv', 'pipelinevariable'],
  ['vb', 'verbose'], ['db', 'debug'], ['proga', 'progressaction'],
])
/** node's and bun's options that run code given on the command line: `-e`, `-p`, `-pe`, `--eval`, `--print`. */
const NODE_EVAL = /^-[a-zA-Z]*[ep]$|^--(?:eval|print)(?:=|$)/
/** node's options that take the next word as their value. */
const NODE_VALUE_OPTIONS: ReadonlySet<string> = new Set(['-r', '--require', '--import', '--loader', '--experimental-loader', '-C', '--conditions', '--input-type', '--inspect-port', '--title', '--env-file', '--watch-path'])
/** Programs that always reach another machine. */
const REMOTE_SHELLS: ReadonlySet<string> = new Set(['ssh', 'scp', 'sftp'])
const PACKAGE_MANAGERS: ReadonlySet<string> = new Set(['npm', 'pnpm', 'yarn', 'bun'])
/** Package manager commands that change a registry. */
const PM_EXTERNAL: ReadonlySet<string> = new Set(['publish', 'unpublish', 'deprecate', 'dist-tag', 'owner'])
/** Package manager commands that act only here (`install` reads the registry and writes node_modules). */
const PM_LOCAL: ReadonlySet<string> = new Set(['install', 'i', 'ci', 'list', 'ls', 'why', 'outdated'])
/** Package manager commands that run a script or a tool named by the next word. */
const PM_RUNNERS: ReadonlySet<string> = new Set(['run', 'exec', 'dlx', 'x'])
/** Scripts and tools of a package that only check or build here; `test:e2e` counts by its part before the colon. */
const LOCAL_SCRIPTS: ReadonlySet<string> = new Set(['test', 't', 'lint', 'typecheck', 'build', 'format', 'check', 'vitest', 'tsc', 'eslint', 'prettier', 'playwright'])
/** Shells whose `-c` (PowerShell: `-Command`) string is a command line of its own. */
const SHELLS: ReadonlySet<string> = new Set(['sh', 'bash', 'zsh', 'dash', 'pwsh', 'powershell'])
/** Programs that run the command after their own options: `env A=1 cmd`, `timeout 10 cmd`, `nohup cmd`. */
const PREFIXES: ReadonlySet<string> = new Set(['env', 'time', 'nice', 'nohup', 'command', 'builtin', 'timeout'])
/** Shell keywords: the command after them is the one that runs; a loop header alone runs nothing. */
const KEYWORDS: ReadonlySet<string> = new Set(['if', 'then', 'else', 'elif', 'fi', 'while', 'until', 'do', 'done', 'esac', '!', '{', '}'])
/** Headers that run nothing themselves: `for f in a b`, `case $x in a` (a `$(…)` in them is a command of its own). */
const HEADERS: ReadonlySet<string> = new Set(['for', 'select', 'case'])
/**
 * Programs that act only on this machine, whatever their arguments. rsync is here too: its copy to
 * another machine is told apart first (externalCommand). git, gh, curl, wget and PowerShell's HTTP
 * cmdlets are not: they are local only in the forms their own reading finds local (gitVerdict,
 * ghLocal, curlVerdict, wgetVerdict, psHttpVerdict). find, node, python and awk are local unless they
 * run a command or code of their own (isLocal).
 */
const LOCAL_PROGRAMS: ReadonlySet<string> = new Set([
  'rsync',
  'cd', 'pwd', 'ls', 'cat', 'head', 'tail', 'less', 'grep', 'egrep', 'rg', 'find', 'fd', 'wc', 'sort', 'uniq', 'cut', 'tr',
  'sed', 'awk', 'jq', 'diff', 'cmp', 'comm', 'echo', 'printf', 'true', 'false', 'test', '[', '[[', 'export', 'set', 'unset',
  'sleep', 'date', 'which', 'type', 'mkdir', 'rmdir', 'rm', 'cp', 'mv', 'touch', 'ln', 'chmod', 'stat', 'du', 'df', 'file',
  'basename', 'dirname', 'realpath', 'readlink', 'tee', 'tar', 'zip', 'unzip', 'gzip', 'gunzip', 'shasum', 'ps', 'pgrep',
  'uname', 'whoami', 'seq', 'wait', 'exit', 'node', 'python', 'python3', 'tsc', 'vitest', 'eslint', 'prettier',
  'get-content', 'get-childitem', 'select-string', 'set-location', 'write-output', 'write-host', 'test-path', 'get-item',
  'select-object', 'where-object', 'foreach-object', 'sort-object', 'measure-object', 'out-null',
])

/** A target word kept in a summary: a branch, a remote, a PR number, an endpoint — one short word, no prose. */
const SAFE_WORD = /^[\w./#:@+?&=%~-]{1,80}$/
/** Longest summary kept of an action. */
const DESCRIPTION_MAX = 160

/**
 * The external and unclassified calls of a turn, given its events, in the order they were called. A call that was cut off
 * (`cutOff` of its result) has no result: nobody knows what it did.
 */
export function externalActions(events: readonly AgentEvent[]): ExternalAction[] {
  const results = new Set<string>()
  for (const event of events) if (event.type === 'tool_result' && event.cutOff !== true) results.add(event.toolUseId)
  const actions: ExternalAction[] = []
  const seen = new Set<string>()
  for (const event of events) {
    if (event.type !== 'tool_use' || event.parentToolUseId !== null || seen.has(event.id)) continue
    seen.add(event.id)
    const found = classifyCall(event.name, event.input)
    if (found !== null) actions.push({ toolUseId: event.id, tool: event.name, description: shorten(found.description), done: results.has(event.id), known: found.known })
  }
  return actions
}

interface Found {
  description: string
  known: boolean
}

/** What the call may have done outside the Session, or null when it is local. */
function classifyCall(tool: string, input: unknown): Found | null {
  const fields = record(input)
  if (SHELL_TOOLS.has(tool)) {
    const verdict = classifyLine(commandText(fields.command), tool === 'PowerShell')
    if (fields.run_in_background === true) return { description: `background task: ${verdict.all.join('; ')}`, known: true }
    if (verdict.external.length > 0) return { description: verdict.external.join('; '), known: true }
    return verdict.unclassified.length > 0 ? { description: verdict.unclassified.join('; '), known: false } : null
  }
  if (AGENT_TOOLS.has(tool)) {
    const kind = safe(fields.subagent_type) ?? safe(fields.name)
    return { description: kind === null ? tool : `${tool} (${kind})`, known: true }
  }
  if (tool === SEND_TOOL) {
    const to = safe(fields.to)
    return { description: to === null ? 'SendMessage' : `SendMessage to ${to}`, known: true }
  }
  const mcp = /^mcp__(.+?)__(.+)$/.exec(tool)
  if (mcp !== null) {
    const known = WORFY_MCP_TOOLS.get(mcp[1] as string)
    // An MCP tool worfy does not know may change anything: read the safe way.
    return known !== undefined && known[mcp[2] as string] === false ? null : { description: safe(tool) ?? 'an MCP tool', known: true }
  }
  if (LOCAL_TOOLS.has(tool)) return null
  return { description: safe(tool) ?? 'a tool', known: true }
}

interface LineVerdict {
  /** Summaries of the simple commands that write outside. */
  external: string[]
  /** Summaries of the simple commands that are neither known local nor known external. */
  unclassified: string[]
  /** Summaries of every simple command. */
  all: string[]
}

/** How the simple commands of a command line read: external, unclassified or local. `ps`: the line is PowerShell's. */
function classifyLine(line: string, ps: boolean): LineVerdict {
  const verdict: LineVerdict = { external: [], unclassified: [], all: [] }
  for (const words of shellSegments(line)) {
    const external = externalCommand(words, ps)
    if (external !== null) {
      verdict.external.push(...external)
      verdict.all.push(...external)
      continue
    }
    const summary = commandSummary(words)
    verdict.all.push(summary)
    if (!isLocal(words, ps)) verdict.unclassified.push(summary)
  }
  return verdict
}

/**
 * The summaries of what a simple command writes outside, or null when it writes nothing known. A
 * program anywhere in the command counts (`xargs git push`, `find … -exec curl -d …`), and so does a
 * quoted command inside it (`bash -c 'git push'`, `ssh host "cd x && git push"`): a false «external»
 * is safer than a miss.
 */
function externalCommand(words: readonly string[], ps: boolean): string[] | null {
  for (let i = 0; i < words.length; i++) {
    const summary = externalAt(words, i, ps)
    if (summary !== null) return [summary]
  }
  const nested: string[] = []
  // The quotes are gone from the word, so each level is shorter than the one above it.
  for (const word of words) if (/\s/.test(word)) nested.push(...classifyLine(word, ps).external)
  return nested.length > 0 ? nested : null
}

/** The summary of the external command that starts at `words[i]`, or null. */
function externalAt(words: readonly string[], i: number, ps: boolean): string | null {
  const program = programName(words[i] as string)
  const args = words.slice(i + 1)
  if (program === 'git') return externalOf(gitVerdict(args))
  if (program === 'gh') return ghExternal(args)
  const http = httpVerdict(program, args, ps)
  if (http !== null) return externalOf(http)
  if (REMOTE_SHELLS.has(program)) return program
  if (program === 'rsync') return args.some((arg) => /^[^-/\\][^\s/\\]*:/.test(arg) && !/^[A-Za-z]:[\\/]/.test(arg)) ? 'rsync' : null
  if (PACKAGE_MANAGERS.has(program)) {
    // `yarn npm publish` (Yarn 2 and later) as well as `npm publish`.
    const subs = args.filter((arg) => !arg.startsWith('-')).slice(0, 2)
    const [first, second] = subs
    if (first !== undefined && PM_EXTERNAL.has(first)) return `${program} ${first}`
    return first === 'npm' && second !== undefined && PM_EXTERNAL.has(second) ? `${program} npm ${second}` : null
  }
  if (program === 'docker' || program === 'podman') {
    const sub = args.find((arg) => !arg.startsWith('-'))
    return sub === 'push' ? withTargets(`${program} push`, args.slice(args.indexOf(sub) + 1), 1, false) : null
  }
  return null
}

/** `git`, `/usr/bin/git`, `git.exe`, `Invoke-WebRequest` → `git`, …, `invoke-webrequest`. */
function programName(word: string): string {
  const name = word.split(/[\\/]/).pop() ?? word
  return name.toLowerCase().replace(/\.exe$/, '')
}

/** How a program's own reading of its arguments came out: it writes outside, it is local, or it cannot tell. */
type Verdict = { kind: 'external'; summary: string } | { kind: 'local' } | { kind: 'unclear' }
const LOCAL: Verdict = { kind: 'local' }
const UNCLEAR: Verdict = { kind: 'unclear' }
const externalOf = (verdict: Verdict): string | null => (verdict.kind === 'external' ? verdict.summary : null)

/** Where git's subcommand is: after its global options and their values (`-C <path>`, `-c k=v`). */
function gitSubcommandAt(args: readonly string[]): number {
  let i = 0
  while (i < args.length && (args[i] as string).startsWith('-')) i += GIT_VALUE_OPTIONS.has(args[i] as string) ? 2 : 1
  return i
}

/** Whether git's global options make it run a program: a `-c` key of GIT_PROGRAM_CONFIG, or `--exec-path=`. */
function gitGlobalsRunProgram(globals: readonly string[]): boolean {
  return globals.some((arg, j) => {
    const config = arg === '-c' || arg === '--config-env' ? globals[j + 1] : arg.startsWith('--config-env=') ? arg.slice('--config-env='.length) : undefined
    return (config !== undefined && GIT_PROGRAM_CONFIG.test(config)) || arg.startsWith('--exec-path=')
  })
}

/** Whether an option of a git read command runs a program: GIT_PROGRAM_OPTIONS by any prefix, grep's `-O`, ls-remote's `-u`. */
function gitRunsProgram(subcommand: string, arg: string): boolean {
  if (arg.startsWith('--')) {
    const name = arg.slice(2).split('=')[0] as string
    return name !== '' && GIT_PROGRAM_OPTIONS.some((option) => option.startsWith(name))
  }
  return (subcommand === 'grep' && /^-[a-zA-Z]*O/.test(arg)) || (subcommand === 'ls-remote' && /^-[a-zA-Z]*u/.test(arg))
}

function gitVerdict(args: readonly string[]): Verdict {
  const at = gitSubcommandAt(args)
  const subcommand = args[at]
  const rest = args.slice(at + 1)
  // `git` alone, `git --version`.
  if (subcommand === undefined) return LOCAL
  const tagReads = subcommand === 'tag' && !rest.some((arg) => GIT_TAG_WRITE.test(arg)) && (positionals(rest).length === 0 || rest.some((arg) => GIT_LIST_OPTIONS.test(arg)))
  if (GIT_EXTERNAL.has(subcommand) && !tagReads) return { kind: 'external', summary: GIT_TARGETED.has(subcommand) ? withTargets(`git ${subcommand}`, rest, 2, true) : `git ${subcommand}` }
  if (gitGlobalsRunProgram(args.slice(0, at)) || rest.some((arg) => gitRunsProgram(subcommand, arg))) return UNCLEAR
  if (tagReads || GIT_READ.has(subcommand) || GIT_READ_FORMS[subcommand]?.(rest) === true) return LOCAL
  return UNCLEAR
}

/** curl: external with a method that writes, or with a body or an upload; unclear with an option it does not read. */
function curlVerdict(args: readonly string[]): Verdict {
  let method: string | null = null
  let body = false
  let upload = false
  let get = false
  const urls: string[] = []
  // What an option with its value means; false when the command cannot be read.
  const take = (name: string, value: string | undefined): boolean => {
    if (value === undefined || name === '-K' || name === '--config') return false
    if (name === '-X' || name === '--request') method = value
    else if (CURL_BODY.has(name)) body = true
    else if (name === '-T' || name === '--upload-file') upload = true
    else if (name === '--url') urls.push(value)
    return true
  }
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=')
      const name = eq === -1 ? arg : arg.slice(0, eq)
      if (CURL_LONG_FLAGS.has(name)) get ||= name === '--get'
      else if (!CURL_LONG_VALUE.has(name) || !take(name, eq === -1 ? args[++i] : arg.slice(eq + 1))) return UNCLEAR
    } else if (arg.startsWith('-')) {
      for (let j = 1; j < arg.length; j++) {
        const letter = arg[j] as string
        if (CURL_SHORT_FLAGS.has(letter)) {
          get ||= letter === 'G'
          continue
        }
        // The rest of the word is the value (`-XPOST`, `-sdx`), else the next word.
        if (!CURL_SHORT_VALUE.has(letter) || !take(`-${letter}`, j + 1 < arg.length ? arg.slice(j + 1) : args[++i])) return UNCLEAR
        break
      }
    } else urls.push(arg)
  }
  // `-I` (HEAD) reads like GET, so it needs no method of its own.
  const sent: string = method ?? (upload ? 'PUT' : body && !get ? 'POST' : 'GET')
  if (READ_METHODS.has(sent.toUpperCase())) return LOCAL
  return { kind: 'external', summary: withTargets(`curl ${safe(sent.toUpperCase()) ?? '…'}`, urls.filter((url) => /^https?:\/\//.test(url)).slice(0, 1), 1, false) }
}

function ghExternal(args: readonly string[]): string | null {
  const at = args.findIndex((word) => !word.startsWith('-'))
  const group = args[at]
  if (group === 'api') return externalOf(ghApiVerdict(args.slice(at + 1)))
  // `gh` alone or `gh --version`: no group.
  if (group === undefined || GH_READ_GROUPS.has(group)) return null
  const rest = args.slice(at + 1)
  const verbAt = rest.findIndex((word) => !word.startsWith('-'))
  const verb = rest[verbAt]
  // `gh pr` alone prints help.
  if (verb === undefined || GH_READ_VERBS.has(verb)) return null
  return withTargets(`gh ${safe(group) ?? '…'} ${safe(verb) ?? '…'}`, rest.slice(verbAt + 1), 1, false)
}

/** gh that acts only here: `gh api` as its own reading finds it, any other gh command when it does not write. */
function ghLocal(args: readonly string[]): boolean {
  const at = args.findIndex((word) => !word.startsWith('-'))
  return args[at] === 'api' ? ghApiVerdict(args.slice(at + 1)).kind === 'local' : ghExternal(args) === null
}

/** A `gh api` call as gh reads its options: the fields as written, `name=value`. */
export interface GhApiCall {
  method: string | null
  endpoint: string | null
  fields: readonly string[]
  /** `--input`: the body comes from a file. */
  input: boolean
}

/** Reads the options of `gh api`; null with one it does not know, or one without its value. */
export function ghApiCall(args: readonly string[]): GhApiCall | null {
  let method = null as string | null
  let input = false
  let endpoint: string | null = null
  const fields: string[] = []
  // What an option with its value means; false when the command cannot be read.
  const take = (name: string, value: string | undefined): boolean => {
    if (value === undefined) return false
    if (name === '-X' || name === '--method') method = value
    else if (name === '--input') input = true
    else if (GH_API_FIELDS.has(name)) fields.push(value)
    return true
  }
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=')
      const name = eq === -1 ? arg : arg.slice(0, eq)
      if (!GH_API_LONG_FLAGS.has(name) && (!GH_API_LONG_VALUE.has(name) || !take(name, eq === -1 ? args[++i] : arg.slice(eq + 1)))) return null
    } else if (arg.startsWith('-')) {
      for (let j = 1; j < arg.length; j++) {
        const letter = arg[j] as string
        if (GH_API_SHORT_FLAGS.has(letter)) continue
        // The rest of the word is the value (`-XPUT`, `-X=PUT`), else the next word.
        if (!GH_API_SHORT_VALUE.has(letter) || !take(`-${letter}`, j + 1 < arg.length ? arg.slice(j + 1).replace(/^=/, '') : args[++i])) return null
        break
      }
    } else endpoint ??= arg
  }
  return { method, endpoint, fields, input }
}

/** `gh api`: external with a method that writes, or with a body and no method (gh then sends POST). */
function ghApiVerdict(args: readonly string[]): Verdict {
  const call = ghApiCall(args)
  if (call === null) return UNCLEAR
  const { method, endpoint } = call
  const writes = method === null ? call.input || call.fields.length > 0 : !READ_METHODS.has(method.toUpperCase())
  if (!writes) return LOCAL
  return { kind: 'external', summary: withTargets(`gh api ${method === null ? 'POST' : (safe(method.toUpperCase()) ?? '…')}`, endpoint === null ? [] : [endpoint], 1, false) }
}

/**
 * The option `name` stands for: an alias, the option itself, or the one option it is a prefix of
 * (PowerShell and GNU getopt read any unambiguous prefix); null when it is unknown or ambiguous.
 */
function uniqueOption(name: string, options: readonly string[], aliases: ReadonlyMap<string, string>): string | null {
  const alias = aliases.get(name)
  if (alias !== undefined) return alias
  if (options.includes(name)) return name
  const matches = options.filter((option) => option.startsWith(name))
  return matches.length === 1 ? (matches[0] as string) : null
}

/** wget: external with a method that writes, or with a body (wget then sends POST); unclear with an option it does not read. */
function wgetVerdict(args: readonly string[]): Verdict {
  let method = null as string | null
  let body = false
  const urls: string[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=')
      const name = uniqueOption(arg.slice(2, eq === -1 ? arg.length : eq), WGET_LONG_NAMES, new Map())
      if (name === null) return UNCLEAR
      if (WGET_LONG_FLAGS.has(name)) continue
      const value = eq === -1 ? args[++i] : arg.slice(eq + 1)
      if (value === undefined) return UNCLEAR
      if (name === 'method') method = value
      else if (WGET_BODY.has(name)) body = true
    } else if (arg.startsWith('-')) {
      for (let j = 1; j < arg.length; j++) {
        const letter = arg[j] as string
        if (WGET_SHORT_FLAGS.has(letter)) continue
        // `-e` (a wgetrc command) is in neither list. The rest of the word is the value, else the next word.
        if (!WGET_SHORT_VALUE.has(letter) || (j + 1 === arg.length && args[++i] === undefined)) return UNCLEAR
        break
      }
    } else urls.push(arg)
  }
  const sent = method ?? (body ? 'POST' : 'GET')
  if (READ_METHODS.has(sent.toUpperCase())) return LOCAL
  return { kind: 'external', summary: withTargets(`wget ${safe(sent.toUpperCase()) ?? '…'}`, urls.filter((url) => /^https?:\/\//.test(url)).slice(0, 1), 1, false) }
}

/**
 * PowerShell's Invoke-WebRequest and Invoke-RestMethod: external with a `-Method` or `-CustomMethod`
 * that writes, or with `-Body`, `-InFile` or `-Form`; local only when read as GET or HEAD. Parameters
 * are read in any case, by an alias or any unambiguous prefix (`-Meth`, `-CM`) and in the colon form
 * (`-Method:Post`). A parameter it does not know, splatting (`@params`), a method in a variable or a
 * second positional word is unclear.
 */
function psHttpVerdict(program: string, args: readonly string[]): Verdict {
  let method: string | undefined | null = null
  let body = false
  let uris = 0
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string
    if (arg.startsWith('@')) return UNCLEAR
    if (!arg.startsWith('-')) {
      // Only `-Uri` is positional.
      if (++uris > 1) return UNCLEAR
      continue
    }
    const colon = arg.indexOf(':')
    const parameter = uniqueOption((colon === -1 ? arg.slice(1) : arg.slice(1, colon)).toLowerCase(), PS_HTTP_NAMES, PS_HTTP_ALIASES)
    if (parameter === null) return UNCLEAR
    const value = PS_HTTP_PARAMETERS.get(parameter) === true ? (colon === -1 ? args[++i] : arg.slice(colon + 1)) : undefined
    if (parameter === 'method' || parameter === 'custommethod') method = value
    else if (parameter === 'body' || parameter === 'infile' || parameter === 'form') body = true
  }
  if (method === undefined || method?.startsWith('$') === true) return UNCLEAR
  // `Default` is PowerShell's name for GET.
  const sent = (method ?? (body ? 'POST' : 'GET')).toUpperCase().replace(/^DEFAULT$/, 'GET')
  if (READ_METHODS.has(sent)) return LOCAL
  return { kind: 'external', summary: withTargets(`${program} ${safe(sent) ?? '…'}`, args.filter((arg) => /^https?:\/\//.test(arg)).slice(0, 1), 1, false) }
}

/**
 * The reading of an HTTP client: curl, wget, Invoke-WebRequest or Invoke-RestMethod; null for any
 * other program. In PowerShell (`ps`) `curl` and `wget` may be aliases of Invoke-WebRequest (Windows
 * PowerShell 5.1) or the programs themselves: both readings count, and the less safe one wins.
 */
export function httpVerdict(program: string, args: readonly string[], ps: boolean): Verdict | null {
  if (PS_HTTP.has(program)) return psHttpVerdict(program, args)
  const native = program === 'curl' ? curlVerdict(args) : program === 'wget' ? wgetVerdict(args) : null
  if (native === null || !ps) return native
  const alias = psHttpVerdict(program, args)
  if (native.kind === 'external') return native
  if (alias.kind === 'external') return alias
  return native.kind === 'local' && alias.kind === 'local' ? LOCAL : UNCLEAR
}

/** Whether node runs a file (or only prints its version or help): code from the command line, from stdin or a package script (`--run`) is not. */
function nodeRunsFile(args: readonly string[]): boolean {
  if (args.some((arg) => arg === '-' || NODE_EVAL.test(arg) || /^--run(?:=|$)/.test(arg))) return false
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string
    if (!arg.startsWith('-') || /^(?:-[vh]|--version|--help|--test)$/.test(arg)) return true
    if (NODE_VALUE_OPTIONS.has(arg)) i++
  }
  return false
}

/** Whether python runs a file (or only prints its version or help): `-c`, `-m`, stdin (`-`, no file) are not. */
function pythonRunsFile(args: readonly string[]): boolean {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string
    if (arg === '-' || /^-[bBdEhiIOqsSuvVxPR]*[cm]/.test(arg)) return false
    if (!arg.startsWith('-') || /^(?:-V|-h|--version|--help)$/.test(arg)) return true
    // `-W ignore`, `-X dev`: the next word is the value.
    if (/^-[bBdEhiIOqsSuvVxPR]*[WX]$/.test(arg)) i++
  }
  return false
}

/** Whether every program a simple command runs is known to act only here. */
function isLocal(words: readonly string[], ps: boolean): boolean {
  let k = 0
  while (k < words.length && /^[A-Za-z_]\w*=/.test(words[k] as string)) k++
  if (k === words.length) return true
  const program = programName(words[k] as string)
  const rest = words.slice(k + 1)
  if (HEADERS.has(program)) return true
  if (KEYWORDS.has(program)) return isLocal(rest, ps)
  if (SHELLS.has(program)) {
    // `-c`, `-lc` (Codex runs `bash -lc '…'`), PowerShell's `-Command`.
    const at = rest.findIndex((arg) => /^-[a-z]*c$/.test(arg) || arg.toLowerCase() === '-command')
    const script = at === -1 ? undefined : rest[at + 1]
    if (script === undefined) return false
    const inner = classifyLine(script, program === 'pwsh' || program === 'powershell')
    return inner.external.length === 0 && inner.unclassified.length === 0
  }
  if (PREFIXES.has(program)) {
    let j = 0
    while (j < rest.length && /^(?:-|[A-Za-z_]\w*=|\d+(?:\.\d+)?[smhd]?$)/.test(rest[j] as string)) j++
    return isLocal(rest.slice(j), ps)
  }
  // `bun -e '…'` runs code from the command line, as `node -e` does.
  if (PACKAGE_MANAGERS.has(program)) return !(program === 'bun' && rest.some((arg) => NODE_EVAL.test(arg))) && localPackageCommand(rest)
  if (program === 'npx') return isLocalScript(rest.find((arg) => !arg.startsWith('-')))
  if (program === 'git') return gitVerdict(rest).kind === 'local'
  if (program === 'gh') return ghLocal(rest)
  const http = httpVerdict(program, rest, ps)
  if (http !== null) return http.kind === 'local'
  if (program === 'find') return findCommands(rest).every((command) => isLocal(command, ps))
  // Code from the command line or stdin runs whatever it likes: `node -e`, `python -c`, awk's `system(` and pipes.
  if (program === 'node') return nodeRunsFile(rest)
  if (program === 'python' || program === 'python3') return pythonRunsFile(rest)
  if (program === 'awk') return !rest.some((arg) => /system\s*\(|\|/.test(arg))
  return LOCAL_PROGRAMS.has(program)
}

/** The commands of find's `-exec`, `-execdir`, `-ok` and `-okdir`, each up to its `;` or `+`. */
function findCommands(args: readonly string[]): string[][] {
  const commands: string[][] = []
  for (let i = 0; i < args.length; i++) {
    if (!/^-(?:exec|execdir|ok|okdir)$/.test(args[i] as string)) continue
    const end = args.findIndex((arg, at) => at > i && (arg === ';' || arg === '+'))
    commands.push(args.slice(i + 1, end === -1 ? args.length : end))
    i = end === -1 ? args.length : end
  }
  return commands
}

function localPackageCommand(args: readonly string[]): boolean {
  const at = args.findIndex((arg) => !arg.startsWith('-'))
  const sub = args[at]
  if (sub === undefined) return false
  if (PM_LOCAL.has(sub)) return true
  if (PM_RUNNERS.has(sub)) return isLocalScript(args.slice(at + 1).find((arg) => !arg.startsWith('-')))
  return isLocalScript(sub)
}

function isLocalScript(name: string | undefined): boolean {
  return name !== undefined && LOCAL_SCRIPTS.has(name.split(':')[0] as string)
}

/** A simple command in a few words: its program and its first argument, when that is a short word. */
function commandSummary(words: readonly string[]): string {
  let k = 0
  while (k < words.length - 1 && /^[A-Za-z_]\w*=/.test(words[k] as string)) k++
  const program = safe(programName(words[k] ?? '')) ?? 'a command'
  const args = words.slice(k + 1)
  // git's global options and their values (`-c alias.st=push`) are not its subcommand.
  return withTargets(program, program === 'git' ? args.slice(gitSubcommandAt(args)) : args, 1, true)
}

/**
 * `head` and up to `count` of the first arguments, while they are short words. `skipOptions`: options
 * between them are passed over (git's options take no value); otherwise the first option ends the
 * targets, so the value of `-t <title>` is never taken for one.
 */
function withTargets(head: string, args: readonly string[], count: number, skipOptions: boolean): string {
  const targets: string[] = []
  for (const arg of args) {
    if (targets.length === count) break
    if (arg.startsWith('-') && skipOptions) continue
    // A query string and a fragment are the model's text: a URL is kept up to its `?` or `#`.
    const target = arg.split(/[?#]/)[0] as string
    if (arg.startsWith('-') || !SAFE_WORD.test(target)) break
    targets.push(target)
  }
  return [head, ...targets].join(' ')
}

/** A short word of the model's input (an Agent type, a recipient), or null when it is anything else. */
function safe(value: unknown): string | null {
  return typeof value === 'string' && SAFE_WORD.test(value) ? value : null
}

/**
 * The simple commands of a command line, each as its words with quotes removed. Splits at `;`,
 * `&`, `|` and newlines; a part in `$(…)`, `(…)` or backticks is a command of its own, and the command
 * around it goes on after it. A redirection (`>file`, `2>&1`, `<<EOF`) ends a word, and its target is not a word.
 * Not a shell: enough to find a program and its arguments.
 */
function shellSegments(line: string): string[][] {
  const segments: string[][] = []
  let words: string[] = []
  let word = ''
  let inWord = false
  /** The word was quoted, wholly or in part. */
  let quoted = false
  let target = false
  /** The next target is the delimiter of a here-document (`<<EOF`). */
  let delimiterNext = false
  /** Delimiters of quoted here-documents (`<<'EOF'`) whose lines start after the next newline. */
  const heredocs: string[] = []
  const endWord = (): void => {
    if (inWord && !target) words.push(word)
    if (inWord && target) {
      // Only a quoted delimiter keeps the shell from expanding `$(…)` in the lines: those are read as commands.
      if (delimiterNext && quoted) heredocs.push(word)
      target = false
      delimiterNext = false
    }
    word = ''
    inWord = false
    quoted = false
  }
  const endSegment = (): void => {
    endWord()
    target = false
    if (words.length > 0) segments.push(words)
    words = []
  }
  // The outer command's words while a `$(…)`, `(…)` or backtick part is read; the outer command goes on after it.
  const outer: string[][] = []
  let inBackticks = false
  const open = (): void => {
    endWord()
    outer.push(words)
    words = []
  }
  const close = (): void => {
    endSegment()
    words = outer.pop() ?? []
  }
  for (let i = 0; i < line.length; i++) {
    const char = line[i] as string
    if (char === "'") {
      const closing = line.indexOf(char, i + 1)
      const end = closing === -1 ? line.length : closing
      word += line.slice(i + 1, end)
      inWord = true
      quoted = true
      i = end
    } else if (char === '"') {
      // In double quotes `$(…)` and backticks still run: their commands are read; the rest is the word's text.
      let k = i + 1
      for (; k < line.length && line[k] !== '"'; k++) {
        const inner = line[k] as string
        // A backslash quotes only `$`, a backtick, `"`, itself and a newline here; before anything else it stays.
        const next = line[k + 1]
        if (inner === '\\' && next !== undefined && '$`"\\\n'.includes(next)) {
          if (next !== '\n') word += next
          k++
        } else if (inner === '$' && next === '(') {
          const end = closingParen(line, k + 1)
          segments.push(...shellSegments(line.slice(k + 2, end)))
          k = end
        } else if (inner === '`') {
          const closing = line.indexOf('`', k + 1)
          const end = closing === -1 ? line.length : closing
          segments.push(...shellSegments(line.slice(k + 1, end)))
          k = end
        } else word += inner
      }
      inWord = true
      quoted = true
      i = k
    } else if (char === '\\' && line[i + 1] === '\n') i++
    else if (char === '\\' && i + 1 < line.length) {
      // A backslash before a newline joins the lines; before any other character it makes it literal.
      word += line[++i]
      inWord = true
      quoted = true
    } else if (char === '>' || char === '<' || (char === '&' && line[i + 1] === '>')) {
      // A file descriptor right before the operator (`2>`) is part of it.
      if (inWord && /^\d+$/.test(word)) {
        word = ''
        inWord = false
      } else endWord()
      // `&>`: the `>` is read on the next step, as an operator of its own.
      const from = i
      while (line[i + 1] === line[i] || line[i + 1] === '|') i++
      // `<<` and `<<-` start a here-document; `<<<` is a string.
      delimiterNext = char === '<' && i - from === 1
      if (delimiterNext && line[i + 1] === '-') i++
      if (line[i + 1] === '(') {
        // `<(…)`, `>(…)`: a process substitution is a command of its own, and the target of a `>` before it.
        target = false
        delimiterNext = false
      } else if (line[i + 1] === '&') {
        // `>&2`, `2>&1`: a descriptor, not a file.
        i++
        while (/[\d-]/.test(line[i + 1] ?? '')) i++
      } else target = true
    } else if (char === ' ' || char === '\t') endWord()
    else if (char === '(') open()
    else if (char === ')') close()
    else if (char === '`') {
      if (inBackticks) close()
      else open()
      inBackticks = !inBackticks
    } else if (char === '\n') {
      endSegment()
      i = afterHeredocs(line, i, heredocs.splice(0))
    } else if (';&|\r'.includes(char)) endSegment()
    else {
      word += char
      inWord = true
    }
  }
  endSegment()
  // A `$(` or `(` left open: the outer commands are commands too.
  for (const rest of outer.reverse()) if (rest.length > 0) segments.push(rest)
  return segments
}

/** The index of the `)` that closes the `(` at `open`, past quotes and nested parentheses; the line's end when none does. */
function closingParen(line: string, open: number): number {
  let depth = 0
  for (let k = open; k < line.length; k++) {
    const char = line[k] as string
    if (char === '\\') k++
    else if (char === "'" || char === '"') {
      const closing = line.indexOf(char, k + 1)
      if (closing === -1) return line.length
      k = closing
    } else if (char === '(') depth++
    else if (char === ')' && --depth === 0) return k
  }
  return line.length
}

/** Where the lines of the here-documents that start after the newline at `i` end: the newline after the last delimiter's line. */
function afterHeredocs(line: string, i: number, delimiters: readonly string[]): number {
  let at = i
  for (const delimiter of delimiters) {
    while (at < line.length) {
      const next = line.indexOf('\n', at + 1)
      const end = next === -1 ? line.length : next
      const text = line.slice(at + 1, end).replace(/\r$/, '').replace(/^\t+/, '')
      at = end
      if (text === delimiter) break
    }
  }
  return at
}

function record(input: unknown): Record<string, unknown> {
  return input !== null && typeof input === 'object' ? (input as Record<string, unknown>) : {}
}

/** A command as one line: a string, or the argv array some Vendors give. */
function commandText(value: unknown): string {
  if (Array.isArray(value)) return value.filter((part): part is string => typeof part === 'string').join(' ')
  return typeof value === 'string' ? value : ''
}

function shorten(description: string): string {
  return description.length > DESCRIPTION_MAX ? `${description.slice(0, DESCRIPTION_MAX - 1)}…` : description
}

export type RefusedReason = 'not-transient' | 'in-flight' | 'cap'

export type RetryDecision =
  | { kind: 'retry'; attempt: number; of: number; delayMs: number }
  /** `inFlight`: the calls without a result, for the line «not retried: … may or may not have run». */
  | { kind: 'refused'; reason: RefusedReason; inFlight: ExternalAction[] }

export interface RetryInput {
  failure: TurnFailure
  /** The retry this would be, 1 for the first after a turn that ended well. */
  attempt: number
  actions: readonly ExternalAction[]
  /** A random number in [0, 1) for the jitter of the pause. */
  random: number
}

/**
 * Whether to continue after the failed turn, and after what pause. Refused, in this order: a failure
 * that is not temporary; an external or unclassified call without a result (it may or may not have
 * run, so the human looks first, whatever the count); the retries used up.
 */
export function retryDecision({ failure, attempt, actions, random }: RetryInput): RetryDecision {
  if (failure.kind !== 'transient') return { kind: 'refused', reason: 'not-transient', inFlight: [] }
  const inFlight = actions.filter((action) => !action.done)
  if (inFlight.length > 0) return { kind: 'refused', reason: 'in-flight', inFlight }
  if (attempt > MAX_RETRIES) return { kind: 'refused', reason: 'cap', inFlight: [] }
  return { kind: 'retry', attempt, of: MAX_RETRIES, delayMs: retryDelay(attempt, random) }
}

/** The temporary error in the words of the continuation text. */
const ERROR_WORDS: Record<TransientError, string> = {
  'api-500': 'API error 500',
  'api-502': 'API error 502',
  'api-503': 'API error 503',
  'api-504': 'API error 504',
  overloaded: 'the API was overloaded',
  connection: 'the connection to the API was lost',
  timeout: 'the request to the API timed out',
  stream: 'the response stream broke off',
}

// Never «nothing reached outside»: a script (`node <file>`, every Harness script) reads as local here,
// though it may push, merge or mark a Ticket done (worfy-retry ticket 04, review round 1).
const CHECK_SENTENCE =
  "Any command of that turn may have changed something outside this Session, a script included: a commit, a push, a PR, a merge, a Ticket's status, an Agent. Before you repeat a command of that turn, check what it already did — git log, gh pr view, the Ticket's file, the task list — and do not do it twice."

export interface RetryTextInput {
  attempt: number
  of: number
  error: TransientError
  /** The turn's calls from externalActions; only those that ran (done) are named. */
  actions: readonly ExternalAction[]
}

/**
 * The message the Orchestrator gets instead of its original one (spec, the section on the retry after an API
 * error, item 3). It never carries the turn's original text, a person's message or the Wave command: the Session
 * keeps the turn's history, and the model continues from it. The actions are worfy's summaries, not the
 * model's words (see the top of this file).
 */
export function retryText({ attempt, of, error, actions }: RetryTextInput): string {
  const ran = actions.filter((action) => action.done && action.known)
  const unclear = actions.filter((action) => action.done && !action.known)
  // Each summary in backticks, so it reads as a name rather than a sentence (it holds no backtick: SAFE_WORD).
  const list = (items: readonly ExternalAction[]): string => items.map((action) => `- \`${action.description}\``).join('\n')
  const lines = [`The previous turn ended with a temporary API error (${ERROR_WORDS[error]}) before it finished (retry ${attempt} of ${of}). Continue from where you stopped.`]
  if (ran.length > 0) lines.push(`These actions of that turn already ran (worfy's summary of the calls):\n${list(ran)}`)
  if (unclear.length > 0) lines.push(`worfy could not tell whether these commands of that turn changed something outside this Session:\n${list(unclear)}`)
  lines.push(CHECK_SENTENCE)
  return lines.join('\n')
}

/**
 * Why worfy restarted, as far as its start can tell (worfy-continuity ticket 05): `update` after "Restart now" of an
 * Update; null for a quit, a crash or a shutdown of the system, which the start does not tell apart.
 */
export type RestartCause = 'update' | null

/** A Subagent of the Session that became Interrupted with the restart, and the Ticket of its Binding. */
export interface RestartSubagent {
  agentId: string
  ticket: { epic: string; num: number } | null
}

export interface RestartTextInput {
  /** When worfy started again, as the person reads it (`14:05`, or with its date on another day). */
  at: string
  cause: RestartCause
  subagents: readonly RestartSubagent[]
}

// Spike 01 of worfy-continuity (question 6): after a crash Claude Code's resume writes a result of its own for a call
// that had none, «Tool call interrupted … its outcome is unknown», and the command itself may have run on to its end.
const CUT_SENTENCE =
  'A call that was running when the turn was cut off has no result, or a result that says it was interrupted: its outcome is unknown, it may have finished after all.'

/**
 * The one message a Session cut off by a restart of worfy gets when it is continued (worfy-continuity ticket 05;
 * src/main/agent/continuity.ts). Like retryText it never carries the turn's original message or the model's words:
 * the Session keeps its history, and the model continues from it. It always asks to check every command before
 * repeating it, as a script (`node <file>`) reads as local here though it may push or merge (spec, risk 9).
 */
export function restartText({ at, cause, subagents }: RestartTextInput): string {
  const lines = [
    cause === 'update'
      ? `worfy was updated and restarted at ${at}, which cut off your previous turn before it finished. From now on this Session runs under the Harness of the new copy of worfy.`
      : `worfy restarted at ${at} (it quit or crashed), which cut off your previous turn before it finished.`,
  ]
  // An id is named only when it is one short word (SAFE_WORD): it comes from a file name, never from the model's text.
  const named = subagents.filter((subagent) => SAFE_WORD.test(subagent.agentId))
  if (named.length > 0) {
    const ticket = (subagent: RestartSubagent): string =>
      subagent.ticket === null ? 'no Ticket' : `Ticket ${subagent.ticket.epic}/${String(subagent.ticket.num).padStart(2, '0')}`
    lines.push(`These Subagents of yours became Interrupted with it:\n${named.map((subagent) => `- \`${subagent.agentId}\` (${ticket(subagent)})`).join('\n')}`)
  }
  lines.push('Continue from where you stopped. A Ticket that was in work goes on as the skill epic-wave says in its section "How to resume a wave".')
  lines.push(CUT_SENTENCE, CHECK_SENTENCE)
  return lines.join('\n')
}

/**
 * The message a built Update sends the Orchestrator of a Project with an Epic in work, once per Update, when
 * "Install updates at a Wave boundary" is on (worfy-dev-speed ticket 07; src/main/update/wave-boundary.ts). Its first
 * line is the one the Harness's orchestrator rules name (harness/hooks/rules/orchestrator.md): what to do after it.
 */
export function waveBoundaryText(version: string): string {
  return [
    `Update ${version} is ready: finish this Wave, start no new one.`,
    'worfy restarts into it once nothing works: no turn, no background task. After the restart this Session gets "continue" with the wave-brief of its Epic.',
  ].join('\n')
}

/** The version of the Update a message told of, when `text` is waveBoundaryText of any build of worfy; else null. */
export const waveBoundaryVersion = (text: string): string | null => /^Update (\S+) is ready: finish this Wave, start no new one\.(?:\n|$)/u.exec(text)?.[1] ?? null

export interface WaveContinueTextInput {
  /** The version of the Update: the one worfy runs now, or with `failed` the one it did not become. */
  version: string
  /** The Update was not installed, or its restart never came: worfy runs as before (worfy-polish ticket 447). */
  failed?: boolean
  epic: string
  /** What `wave-brief <epic>` printed; null when it could not be read. */
  brief: string | null
}

/**
 * The message the Orchestrator gets after worfy restarted at a Wave boundary (worfy-dev-speed ticket 07;
 * src/main/agent/continuity.ts), whether it was idle before the restart or not: the Epic to go on with and its
 * wave-brief, which worfy ran so the Session starts from it. Like restartText it carries no text of the model.
 */
export function waveContinueText({ version, failed = false, epic, brief }: WaveContinueTextInput): string {
  const lines = [
    failed ? `worfy was not updated to ${version}; continue ${epic}.` : `worfy updated to ${version}; continue ${epic}.`,
    `Go on as the skill epic-wave says in "How to resume a wave", then take the next Wave of ${epic}. ${
      failed ? 'worfy runs as before and does not try this Update again by itself: wait for no restart.' : 'From now on this Session runs under the Harness of the new copy of worfy.'
    }`,
  ]
  if (brief === null || brief.trim() === '') lines.push(`The wave-brief of ${epic} could not be read: run \`wave-brief ${epic}\` before anything else.`)
  else lines.push(`The wave-brief of ${epic}, as worfy ran it after the start:`, '```', brief.trimEnd(), '```')
  return lines.join('\n')
}
