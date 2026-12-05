// The Snippet terminals (worfy-polish ticket 208): the shells Run at a code block of a chat starts, one per block, in the
// registry of the Terminal Nodes (pty.ts): the same shell, replay and end with worfy. A key here names the Project, the
// Session and the block, so it is never a Terminal Node's.
//
// main itself is the one subscriber of each shell, not the window that pressed Run: the terminal lives until Close or
// until worfy quits, whichever windows show it. Its output and its state go to every window; its size is the one a
// window gave last.
//
// What runs is the text the caller gave, and nothing else of the caller's: the folder is the Session's, which main finds
// itself (SnippetDeps.folder throws for a Session main does not know), and the shell is the Project's.
import type { SnippetRef, SnippetTerminal } from '../../shared/ipc/terminal'
import type { TerminalShellSetting } from '../../shared/projects/action-templates'
import { SNIPPET_TERMINALS_LIMIT } from '../../shared/terminal/snippet'
import type { OpenResult, ShellExit, TerminalRegistry, TerminalSink } from './pty'

export interface SnippetDeps {
  registry(): Pick<TerminalRegistry, 'open' | 'write' | 'resize' | 'stop' | 'close'>
  /** The folder of a Session of the Project; throws for one main does not know, and for a folder that is gone. */
  folder(projectId: string, sessionId: string): Promise<string>
  /** Which shell the Project's settings ask for on Windows (pty.ts, OpenRequest.shell). */
  shell(projectId: string): TerminalShellSetting | undefined
  output(payload: SnippetRef & { run: number; data: string; end: number }): void
  /** The Snippet terminals of a Session changed. */
  changed(projectId: string, sessionId: string, terminals: SnippetTerminal[]): void
  /** Milliseconds of a clock that only goes on; performance.now() by default. */
  now?: () => number
}

interface Kept {
  ref: SnippetRef
  command: string
  /** Grows with every run of any block: a view of an older run drops the output of the next one. */
  run: number
  /** The shell was started: the windows hear of it. */
  started: boolean
  exit: ShellExit | null
  endedAt: number
  /** Stop was pressed once (Ctrl+C); the next press ends the shell. */
  stopping: boolean
}

/**
 * How long after the end of a run its block is not run again: the second click of a double click, or of Stop, is a
 * press the person did not mean for a command that has ended meanwhile.
 */
export const RUN_AGAIN_MS = 500

export interface SnippetSize {
  cols: number
  rows: number
}

const keyOf = ({ projectId, sessionId, snippetId }: SnippetRef): string => JSON.stringify([projectId, sessionId, snippetId])

export class SnippetTerminals {
  private readonly kept = new Map<string, Kept>()
  /** The shells Close is ending; a next run waits for its own block's, so that it hears nothing of it. */
  private readonly closing = new Map<string, Promise<void>>()
  private runs = 0

  private readonly now: () => number

  constructor(private readonly deps: SnippetDeps) {
    this.now = deps.now ?? (() => performance.now())
  }

  private of(projectId: string, sessionId: string): Kept[] {
    return [...this.kept.values()].filter(({ ref }) => ref.projectId === projectId && ref.sessionId === sessionId)
  }

  list(projectId: string, sessionId: string): SnippetTerminal[] {
    return this.of(projectId, sessionId)
      .filter((each) => each.started)
      .map(({ ref, command, run, exit }) => ({ snippetId: ref.snippetId, command, run, exit }))
  }

  private changed({ projectId, sessionId }: SnippetRef): void {
    this.deps.changed(projectId, sessionId, this.list(projectId, sessionId))
  }

  private sink(key: string, entry: Kept): TerminalSink {
    const current = (): boolean => this.kept.get(key) === entry
    return {
      output: (data, end) => {
        if (current()) this.deps.output({ ...entry.ref, run: entry.run, data, end })
      },
      exit: (exitCode, signal) => {
        if (!current()) return
        entry.exit = { exitCode, signal }
        entry.endedAt = this.now()
        if (entry.started) this.changed(entry.ref)
      },
      started: () => undefined,
    }
  }

  /** Runs `command` for a block: a new shell each time, none while the block's shell still runs or has just ended. */
  async run(ref: SnippetRef, command: string, size: SnippetSize): Promise<void> {
    const key = keyOf(ref)
    const before = this.kept.get(key)
    if (before !== undefined && (before.exit === null || this.now() - before.endedAt < RUN_AGAIN_MS)) return
    if (before === undefined && this.of(ref.projectId, ref.sessionId).length >= SNIPPET_TERMINALS_LIMIT) {
      throw new Error(`${SNIPPET_TERMINALS_LIMIT} terminals are open in this Session: close one of them first`)
    }
    const entry: Kept = { ref, command, run: ++this.runs, started: false, exit: null, endedAt: 0, stopping: false }
    this.kept.set(key, entry)
    try {
      const cwd = await this.deps.folder(ref.projectId, ref.sessionId)
      await this.closing.get(key)
      // Closed meanwhile: nothing was started to close.
      if (this.kept.get(key) !== entry) return
      await this.deps.registry().open(key, { cwd, ...size, restart: true, run: command, shell: () => this.deps.shell(ref.projectId) }, this, this.sink(key, entry))
      entry.started = true
      this.changed(ref)
    } catch (error) {
      // As it was: an ended run keeps its line, a first one leaves none.
      if (this.kept.get(key) === entry) {
        if (before === undefined) this.kept.delete(key)
        else this.kept.set(key, before)
      }
      throw error
    }
  }

  /** The kept output of a block's terminal for a view of it, and the view's size for its shell. Starts nothing. */
  async attach(ref: SnippetRef, size: SnippetSize): Promise<Pick<OpenResult, 'replay' | 'end' | 'sizes'> & { run: number }> {
    const key = keyOf(ref)
    const entry = this.kept.get(key)
    if (entry === undefined) throw new Error('This terminal is closed')
    const { replay, end, sizes } = await this.deps.registry().open(key, { cwd: '', ...size, attach: true }, this, this.sink(key, entry))
    return { run: entry.run, replay, end, sizes }
  }

  input(ref: SnippetRef, data: string, options: { reply: boolean }): void {
    this.deps.registry().write(keyOf(ref), data, this, options)
  }

  resize(ref: SnippetRef, { cols, rows }: SnippetSize): void {
    this.deps.registry().resize(keyOf(ref), cols, rows, this)
  }

  /** Ctrl+C, which the terminal hands to a program of any user; pressed again, the shell is ended. Its output stays. */
  async stop(ref: SnippetRef): Promise<void> {
    const key = keyOf(ref)
    const entry = this.kept.get(key)
    if (entry === undefined || entry.exit !== null) return
    if (entry.stopping) return this.deps.registry().stop(key)
    entry.stopping = true
    this.deps.registry().write(key, '\x03', this)
  }

  /** Ends the shell and forgets its output. */
  async close(ref: SnippetRef): Promise<void> {
    const key = keyOf(ref)
    if (!this.kept.delete(key)) return
    this.changed(ref)
    const closing = this.deps.registry().close(key)
    const settled = closing.catch(() => undefined).finally(() => {
      if (this.closing.get(key) === settled) this.closing.delete(key)
    })
    this.closing.set(key, settled)
    await closing
  }

  /** A Project that left the list takes its terminals with it; its shells the registry closes (src/main/ipc/terminal.ts). */
  keepProjects(projectIds: ReadonlySet<string>): void {
    for (const [key, { ref }] of this.kept) if (!projectIds.has(ref.projectId)) this.kept.delete(key)
  }
}
