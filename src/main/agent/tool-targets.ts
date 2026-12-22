// What Claude Code's tools act on: the tools that write a file and the input field that names it, and the tools that
// run a shell command and the input fields they take (worfy-polish ticket 261). One table for "Always allow"
// (claudeAlwaysScope, src/main/vendors/claude/session.ts), the Product Session guard (product-guard.ts), the memory
// guard (memory-guard.ts) and the push guard of a scheduled run (src/main/vendors/claude/push-guard.ts): a tool that
// Claude Code adds is written here once. The lookups answer undefined for a name of Object.prototype (`constructor`).
//
// The auto-approval policy (src/main/agent/auto-approve/policy.ts) keeps its own sets: they hold Codex's `fileChange`
// and `commandExecution` too, and no PowerShell.

/** How a command line is read: Bash's quoting (Git Bash on Windows too), or PowerShell's. */
export type Shell = 'bash' | 'powershell'

/** The tools that write a file, and the field of their input that names it. */
const FILE_TOOLS: Readonly<Record<string, string>> = {
  Edit: 'file_path',
  MultiEdit: 'file_path',
  Write: 'file_path',
  NotebookEdit: 'notebook_path',
}

interface ShellTool {
  /**
   * The input fields worfy knows (BashInput and MonitorInput of the SDK's sdk-tools.d.ts; PowerShell takes Bash's). A
   * field not here may change what runs, so "Always allow" is not offered for a call that has one.
   */
  fields: ReadonlySet<string>
  /** How the guards read the tool's `command`; null: the guards do not judge the tool, and its calls go through. */
  guardedAs: Shell | null
}

const SHELL_FIELDS = ['command', 'description', 'dangerouslyDisableSandbox', 'allowed_domains']
/** The tools that run a shell command from the field `command`. */
const SHELL_TOOLS: ReadonlyMap<string, ShellTool> = new Map<string, ShellTool>([
  ['Bash', { fields: new Set([...SHELL_FIELDS, 'timeout', 'run_in_background']), guardedAs: 'bash' }],
  ['PowerShell', { fields: new Set([...SHELL_FIELDS, 'timeout', 'run_in_background']), guardedAs: 'powershell' }],
  // "Always allow" knows Monitor (worfy-polish ticket 256); the guards do not judge it yet.
  ['Monitor', { fields: new Set([...SHELL_FIELDS, 'timeout_ms']), guardedAs: null }],
])

/** The input field that names the file `tool` writes; undefined when it is no file tool. */
export const fileToolField = (tool: string): string | undefined => (Object.hasOwn(FILE_TOOLS, tool) ? FILE_TOOLS[tool] : undefined)

/** The input fields worfy knows of the shell tool `tool`; undefined when it is none. */
export const shellToolFields = (tool: string): ReadonlySet<string> | undefined => SHELL_TOOLS.get(tool)?.fields

/** How a guard reads the `command` of `tool`; undefined when the guards do not judge it as a shell tool. */
export const guardedShell = (tool: string): Shell | undefined => SHELL_TOOLS.get(tool)?.guardedAs ?? undefined
