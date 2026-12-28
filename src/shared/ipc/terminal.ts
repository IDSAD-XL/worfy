// The `terminal` domain: the user's interactive shell in a Terminal Node, run by main through
// node-pty (src/main/terminal/pty.ts). Handled in src/main/ipc/terminal.ts (ADR-0006).
//
// A terminal is named by its Project and its Node: one shell per Terminal Node. `terminal.open`
// starts the shell, or attaches to the one already running, and answers with the output kept so
// far; later output arrives on `terminal.output`. Each chunk carries `end`, the length of all
// output so far, and the answer to open carries the `end` of its replay, so a client drops what
// it already has. A shell that exited on its own stays exited: open answers with its exit and
// output, and starts a new shell only when asked to (`restart`); every client that opened the
// terminal hears of the new shell on `terminal.started` and opens again. The shell runs until
// `terminal.close`, the removal of its Node from the Layout, the last client that opened it going
// away or the app quitting.
//
// Several screens (worfy-link ticket 05, ADR-0053): every client that opened a terminal gets every
// chunk, with the same `end`, and may type into it. The pty has one size: the size of the client
// that typed or clicked in it last (`terminal.input`, `terminal.takeSize`); an answer of the
// client's terminal to the program (`terminal.input` with `reply`) is not typing. `terminal.resize` from
// that client applies at once; from another client it is remembered until that client types or
// clicks.
//
// `terminal.open` may name a command (worfy-harness ticket 19): main types it into the shell it
// starts, once the shell has started. Only the commands of TERMINAL_COMMANDS are accepted, so over
// `terminal.open` the renderer still never names a program of its own; opening a shell that already
// runs types nothing. The one channel that takes a command from the renderer is `terminal.snippet.run`.
//
// The Snippet terminals (worfy-polish ticket 208): Run at a code block of a chat. A shell of its own per block, run by
// main (src/main/terminal/snippets.ts) over channels of their own. All of them are `local`: a Linked machine never runs
// a command here; a Card and an agent have no IPC at all. The caller names the Session and the block and gives the
// block's text; the folder and the shell are main's to choose.
import { z } from 'zod'
import { terminalShellSettingSchema } from '../projects/action-templates'
import { RUN_COMMAND_LIMIT, runnableText } from '../terminal/snippet'
import { eventChannel, invokeChannel } from './channels'

/** The `kind` of a Terminal Node in the Layout. */
export const TERMINAL_NODE_KIND = 'terminal'

/** The size the renderer asks for; main clamps it to 20–500 columns × 5–300 rows. */
const cells = z.number().int().positive().max(10_000)

/**
 * The commands main types into a new shell when `terminal.open` asks: `gh auth login` — the
 * first-run screen's sign-in to GitHub (worfy-harness ticket 19); the user answers gh there.
 */
export const TERMINAL_COMMANDS = ['gh auth login'] as const
export const terminalCommandSchema = z.enum(TERMINAL_COMMANDS)
export type TerminalCommand = z.infer<typeof terminalCommandSchema>

/**
 * A size of the pty and where in the output it began: `at` counts as `end` does. The output from
 * `at` to the next size's `at` came at `cols`×`rows` (worfy-windows ticket 89).
 */
export const replaySizeSchema = z.object({ at: z.number().int().nonnegative(), cols: cells, rows: cells })
export type ReplaySize = z.infer<typeof replaySizeSchema>

/** The sizes of an answer to open go up and stay within its output: `at` from 0, never down, at most `end`. */
export function sizesInOrder(value: { end: number; sizes?: ReplaySize[] | undefined }, context: z.RefinementCtx): void {
  let previous = 0
  for (const [index, size] of (value.sizes ?? []).entries()) {
    if (size.at < previous || size.at > value.end) context.addIssue({ code: 'custom', path: ['sizes', index, 'at'], message: `${size.at} is not between ${previous} and the end ${value.end}` })
    previous = Math.max(previous, size.at)
  }
}

const terminalRef = {
  projectId: z.string().min(1),
  nodeId: z.string().min(1).max(200),
}

export const terminalOpen = invokeChannel(
  'terminal.open',
  z.object({
    ...terminalRef,
    cols: cells,
    rows: cells,
    /** Start a new shell even when the last one exited on its own (the Restart button). */
    restart: z.boolean().optional(),
    /** Typed into the shell with a newline once it has started; only when this call starts the shell. */
    command: terminalCommandSchema.optional(),
  }),
  z.object({
    pid: z.number().int().positive(),
    /** The shell's file name, e.g. `zsh`. */
    shell: z.string().min(1),
    /** Output kept so far (the last 256 KB), to redraw an attached terminal. */
    replay: z.string(),
    /** Length of all output so far; `replay` ends there. */
    end: z.number().int().nonnegative(),
    /**
     * The sizes of the pty `replay` came at: the size at its start, then one per resize; the last is
     * the size the pty has now. A view writes `replay` with these resizes in their places. Optional:
     * without it a view writes `replay` at its own size, as before.
     */
    sizes: z.array(replaySizeSchema).optional(),
    /** True when this call started the shell, false when it attached to a running one. */
    started: z.boolean(),
    /** The exit of a shell that ended on its own and was not restarted; nothing runs then. */
    exited: z.object({ exitCode: z.number().int(), signal: z.number().int().nullable() }).nullable(),
  }).superRefine(sizesInOrder),
  'project',
  'write',
)

/**
 * The shells a Terminal can start on the Machine that answers, for the choice in the settings of a
 * Project (worfy-windows ticket 10). Empty where there is nothing to choose: on macOS and Linux the
 * shell is `$SHELL`. On Windows: PowerShell, named as the one that would start, and Git Bash.
 */
export const terminalShells = invokeChannel(
  'terminal.shells',
  z.void(),
  z.array(
    z.object({
      id: terminalShellSettingSchema,
      /** How the settings name it, e.g. `PowerShell (pwsh)`. */
      label: z.string().min(1),
      /** False when it is not on this Machine: a Terminal that asks for it starts PowerShell. */
      found: z.boolean(),
    }),
  ),
  'project',
  'read',
)

/** The most characters one call types into a shell; a longer paste goes in several (inputPieces). */
export const TERMINAL_INPUT_LIMIT = 1_000_000

/** `data` in the pieces a call takes, in order; none ends in the middle of a character. */
export function inputPieces(data: string): string[] {
  const pieces: string[] = []
  for (let start = 0; start < data.length; ) {
    let end = start + TERMINAL_INPUT_LIMIT
    // The first half of a surrogate pair goes with its second half: alone, it reaches the shell as another character.
    const last = data.charCodeAt(end - 1)
    if (end < data.length && last >= 0xd800 && last <= 0xdbff) end--
    pieces.push(data.slice(start, end))
    start = end
  }
  return pieces
}

/**
 * Keys typed or pasted in the terminal. `reply` marks an answer of the caller's terminal to the
 * program instead (a focus report): it reaches the shell the same way, but
 * does not give the caller the size of the pty (worfy-windows ticket 39). A marked answer to a
 * request whose answer does not depend on the view (cursor position, device attributes, status,
 * modes, settings) goes nowhere: main answers those itself; of the views' answers to a colour
 * query only the first passes (src/main/terminal/cursor-answers.ts, worfy-windows ticket 68). `view`
 * names the caller's view that sent a marked answer: one window may show a shell in two views at
 * once (focus mode), and main tells the views apart by window and `view`.
 */
export const terminalInput = invokeChannel(
  'terminal.input',
  z.object({ ...terminalRef, data: z.string().min(1).max(TERMINAL_INPUT_LIMIT), reply: z.boolean().optional(), view: z.string().min(1).max(64).optional() }),
  z.void(),
  'project',
  'write',
)

/** The size of the caller's view; the pty takes it only while the caller owns the size. */
export const terminalResize = invokeChannel('terminal.resize', z.object({ ...terminalRef, cols: cells, rows: cells }), z.void(), 'project', 'write')

/** A click in the caller's view: the caller owns the size from now on, and the pty takes this size. */
export const terminalTakeSize = invokeChannel('terminal.takeSize', z.object({ ...terminalRef, cols: cells, rows: cells }), z.void(), 'project', 'write')

/** The length a command is cut to in the answer of terminal.running. */
export const COMMAND_SHOWN_MAX = 2000

/**
 * What a close of the Terminal would end (worfy-polish ticket 562). `running`: a command holds the shell; `background`: the
 * shell waits for input and has a job left, running or stopped; `unknown`: worfy could not tell. `command` is its line or
 * the program with its arguments; null when that is not known, or the line began with a space.
 */
export const runningCommandSchema = z.object({ state: z.enum(['idle', 'running', 'background', 'unknown']), command: z.string().nullable() })
export type RunningCommand = z.output<typeof runningCommandSchema>

/** Whether a command runs in the terminal, asked before it is closed. Marked `write`: a screen that may only view sees no command. */
export const terminalRunning = invokeChannel('terminal.running', z.object(terminalRef), runningCommandSchema, 'project', 'write')

/** Ends the shell; closing a terminal that is not running is not an error. */
export const terminalClose = invokeChannel('terminal.close', z.object(terminalRef), z.void(), 'project', 'write')

export const terminalOutput = eventChannel(
  'terminal.output',
  z.object({ ...terminalRef, data: z.string(), end: z.number().int().nonnegative() }),
  'project',
  'write',
)

/**
 * The shell `pid` ended on its own (`exit`) or was ended by close. From a Linked machine it may come before the answer to
 * the open of that shell: by the pid the view knows whose end it was. A Machine of an older build sends none.
 */
export const terminalExit = eventChannel(
  'terminal.exit',
  z.object({ ...terminalRef, pid: z.number().int().positive().optional(), exitCode: z.number().int(), signal: z.number().int().nullable() }),
  'project',
  'read',
)

/** A new shell started for the terminal (Restart on some screen); a view showing the old exit opens again. */
export const terminalStarted = eventChannel('terminal.started', z.object({ ...terminalRef, pid: z.number().int().positive() }), 'project', 'read')

/** A code block of a chat: `snippetId` names the message and the block's place in it. */
export const snippetRefSchema = z.object({
  projectId: z.string().min(1),
  sessionId: z.string().min(1).max(200),
  snippetId: z.string().min(1).max(300),
})
export type SnippetRef = z.output<typeof snippetRefSchema>

const shellExit = z.object({ exitCode: z.number().int(), signal: z.number().int().nullable() })

export const snippetTerminalSchema = z.object({
  snippetId: z.string().min(1),
  command: z.string(),
  /** Which run of the block this is: Run again starts another. */
  run: z.number().int().positive(),
  /** Null while it runs. */
  exit: shellExit.nullable(),
  /** Run in the Session before a `/clear`: its block is not in the Session's chat any more. */
  earlier: z.boolean().optional(),
})
export type SnippetTerminal = z.output<typeof snippetTerminalSchema>

/** Runs the text of a block in a new shell in the Session's folder; does nothing while the block's shell runs. */
export const terminalSnippetRun = invokeChannel(
  'terminal.snippet.run',
  snippetRefSchema.extend({ command: z.string().max(RUN_COMMAND_LIMIT).refine(runnableText, 'the text holds characters the block does not show'), cols: cells, rows: cells }),
  z.void(),
  'local',
)

/** The kept output of a block's terminal, to draw it; starts nothing. The shell takes the size of the caller's view. */
export const terminalSnippetAttach = invokeChannel(
  'terminal.snippet.attach',
  snippetRefSchema.extend({ cols: cells, rows: cells }),
  z.object({ run: z.number().int().positive(), replay: z.string(), end: z.number().int().nonnegative(), sizes: z.array(replaySizeSchema) }).superRefine(sizesInOrder),
  'local',
)

/** Keys typed in a block's terminal, or with `reply` an answer of the view to the program, as `terminal.input` has them. */
export const terminalSnippetInput = invokeChannel('terminal.snippet.input', snippetRefSchema.extend({ data: z.string().min(1).max(TERMINAL_INPUT_LIMIT), reply: z.boolean().optional() }), z.void(), 'local')

export const terminalSnippetResize = invokeChannel('terminal.snippet.resize', snippetRefSchema.extend({ cols: cells, rows: cells }), z.void(), 'local')

/** Ctrl+C; the second call ends the shell. The output stays. */
export const terminalSnippetStop = invokeChannel('terminal.snippet.stop', snippetRefSchema, z.void(), 'local')

/** Ends the shell and forgets its output. */
export const terminalSnippetClose = invokeChannel('terminal.snippet.close', snippetRefSchema, z.void(), 'local')

/** The terminals of a Session not closed yet: a window that comes back draws them again. */
export const terminalSnippetList = invokeChannel('terminal.snippet.list', snippetRefSchema.omit({ snippetId: true }), z.array(snippetTerminalSchema), 'local')

export const terminalSnippetOutput = eventChannel(
  'terminal.snippet.output',
  snippetRefSchema.extend({ run: z.number().int().positive(), data: z.string(), end: z.number().int().nonnegative() }),
  'local',
)

/** A terminal of the Session started, exited or was closed; all of its terminals. */
export const terminalSnippetChanged = eventChannel('terminal.snippet.changed', snippetRefSchema.omit({ snippetId: true }).extend({ terminals: z.array(snippetTerminalSchema) }), 'local')

declare module './channels' {
  interface IpcContract {
    'terminal.open': typeof terminalOpen
    'terminal.shells': typeof terminalShells
    'terminal.input': typeof terminalInput
    'terminal.resize': typeof terminalResize
    'terminal.takeSize': typeof terminalTakeSize
    'terminal.close': typeof terminalClose
    'terminal.running': typeof terminalRunning
    'terminal.output': typeof terminalOutput
    'terminal.exit': typeof terminalExit
    'terminal.started': typeof terminalStarted
    'terminal.snippet.run': typeof terminalSnippetRun
    'terminal.snippet.attach': typeof terminalSnippetAttach
    'terminal.snippet.input': typeof terminalSnippetInput
    'terminal.snippet.resize': typeof terminalSnippetResize
    'terminal.snippet.stop': typeof terminalSnippetStop
    'terminal.snippet.close': typeof terminalSnippetClose
    'terminal.snippet.list': typeof terminalSnippetList
    'terminal.snippet.output': typeof terminalSnippetOutput
    'terminal.snippet.changed': typeof terminalSnippetChanged
  }
}
