// The route between the zsh of Terminal Nodes and the features of Terminal AI in main
// (worfy-terminal-ai ticket 03), over the socket of socket.ts with the messages of protocol.ts.
//
//   - push(terminal, message) sends a message to the shell of a Terminal; a shell that is not
//     connected gets nothing.
//   - An `ask` of a shell goes to the handler of its feature: a module of ./features/, found by
//     itself (as src/main/ipc/index.ts finds the handlers of IPC). A feature adds its own file
//     there and does not change this one. Its default export is a ShellFeature.
//   - The settings of Terminal AI go to every shell as `config`: when it connects, and when they
//     change.
//   - onConnection(listener) hears a shell connect and disconnect: the Command request panel is
//     there only while the shell of its Terminal is connected.
//   - An ask whose connection ended without a cancel stays open for ASK_KEPT_MS. A widget of the
//     user's makes the shell give its link up and open it again (rc.d/10-assist.zsh); the shell then
//     asks the same again, under the same id, and that ask takes the open one up: the feature is not
//     asked again (Next command's pause does not start anew, a call to the model goes on), and what
//     it answered in between is sent then.
//
// A Terminal here is the key of its shell in the registry of Terminal Nodes (terminalKey of
// src/main/ipc/terminal.ts). Nothing in this file runs a command or types into a Terminal: what a
// feature answers lands in the line the user is editing, and Enter stays the user's.
import type { ShellState } from '../terminal/osc'
import type { AssistAdmission } from '../terminal/shell-integration'
import { featureEnabled, TERMINAL_AI_FEATURES, type TerminalAiSettings } from '../../shared/terminal-ai/settings'
import type { AssistService } from './assist'
import { FIX_ID_FIRST, isFeatureName, type MainMessage } from './protocol'
import { AssistSocket, errorName, type ShellRequest } from './socket'

/** The Suggestion from the history of commands in `config`: the shell makes it itself, without main. */
export const HISTORY_FEATURE = 'history'

/** How long an ask whose connection ended stays open for the shell to ask the same again. */
export const ASK_KEPT_MS = 2000

/** One `ask` of a shell. */
export interface ShellAsk {
  terminal: string
  id: number
  /** The line being edited, as the shell sent it. */
  line: string
  /**
   * Aborted when the shell cancels the ask, asks something else, disconnects, or its connection ended
   * and the same ask did not come again within ASK_KEPT_MS.
   */
  signal: AbortSignal
}

/** The answers to one ask; each is dropped once the ask is aborted. False: not sent. */
export interface ShellReply {
  /** Grey text after the line, taken with →. */
  show(text: string): boolean
  /** A short grey note instead ("asking Claude…"); an empty text takes it away. */
  status(text: string): boolean
  /** The line becomes `text`. Nothing is run. */
  insert(text: string): boolean
}

/** What main gives a feature besides the ask. */
export interface FeatureContext {
  /** What the shell integration knows of the Terminal's shell; null when it has no integration or is gone. */
  shellState(terminal: string): ShellState | null
  /** The assist service: the model, the settings, the Limits. */
  assist(): Promise<AssistService>
}

/** The default export of a module of ./features/. */
export interface ShellFeature {
  /** The name in `ask <id> <feature> <line>`. */
  feature: string
  ask(ask: ShellAsk, reply: ShellReply, context: FeatureContext): void | Promise<void>
}

/** Loads one module of ./features/, as import.meta.glob returns it. */
export type FeatureLoader = () => Promise<unknown>

/** src/main/terminal-ai/features/<feature>.ts. */
export const featureModules: Record<string, FeatureLoader> = import.meta.glob('./features/*.ts', { import: 'default' })

function isShellFeature(value: unknown): value is ShellFeature {
  if (typeof value !== 'object' || value === null) return false
  const { feature, ask } = value as Partial<ShellFeature>
  return typeof feature === 'string' && isFeatureName(feature) && typeof ask === 'function'
}

/** The settings of Terminal AI as the link reads them. */
export interface SettingsSource {
  current(): TerminalAiSettings
  /** Calls `listener` when the settings may have changed; answers the unsubscribe. */
  subscribe(listener: () => void): () => void
}

/**
 * The features a shell is told are on. The Suggestion from history goes by the switches
 * "Terminal AI" and "Suggestion" alone: "Ask Claude when history has nothing" turns off only the
 * model behind it (`suggest`).
 */
export function configFeatures(settings: TerminalAiSettings): string[] {
  const history = settings.enabled && settings.suggestion ? [HISTORY_FEATURE] : []
  return [...history, ...TERMINAL_AI_FEATURES.filter((feature) => featureEnabled(settings, feature))]
}

/** Hears the shell of `terminal` connect (true) or disconnect (false). */
export type ConnectionListener = (terminal: string, connected: boolean) => void

/** Hears that the line of `terminal` changed since the Fix `id` was asked (`fix` of protocol.ts). */
export type FixCancelListener = (terminal: string, id: number) => void

export interface ShellLinkOptions {
  /** Asked when the first shell connects. */
  settings: () => Promise<SettingsSource>
  context: FeatureContext
  /** The modules of the features; those of ./features/ by default. */
  features?: Record<string, FeatureLoader>
  helloTimeoutMs?: number
}

/** The ask that is open for a Terminal. */
interface OpenAsk {
  id: number
  feature: string
  line: string
  abort: AbortController
  /** Set while its connection is gone: the answers wait here for the same ask to come again. */
  kept: { timer: ReturnType<typeof setTimeout>; answers: MainMessage[] } | null
}

export class ShellLink {
  private readonly socket: AssistSocket
  private features: Promise<Map<string, ShellFeature>> | null = null
  private source: Promise<SettingsSource | null> | null = null
  private unsubscribe: (() => void) | null = null
  /** The `config` last sent to every shell. */
  private config: string | null = null
  /** The open ask of each Terminal. */
  private readonly open = new Map<string, OpenAsk>()
  private readonly connectionListeners = new Set<ConnectionListener>()
  private readonly fixCancelListeners = new Set<FixCancelListener>()
  private closed = false

  constructor(private readonly options: ShellLinkOptions) {
    this.socket = new AssistSocket({
      connected: (terminal) => {
        // The `config` goes after what the listeners say: until it the shell takes a `fix` for one of the time its
        // link was gone (rc.d/50-fix.zsh).
        void this.greet(terminal)
        this.announce(terminal, true)
      },
      message: (terminal, message) => this.receive(terminal, message),
      ended: (terminal, id) => this.keep(terminal, id),
      disconnected: (terminal) => {
        this.abort(terminal)
        this.announce(terminal, false)
      },
      ...(options.helloTimeoutMs === undefined ? {} : { helloTimeoutMs: options.helloTimeoutMs }),
    })
  }

  /**
   * Calls `listener` when the shell of a Terminal connects (after its hello) and when it
   * disconnects; answers the unsubscribe. connected() already answers the new value then.
   */
  onConnection(listener: ConnectionListener): () => void {
    this.connectionListeners.add(listener)
    return () => this.connectionListeners.delete(listener)
  }

  /** Calls `listener` when a shell gives a Fix up; answers the unsubscribe. */
  onFixCancel(listener: FixCancelListener): () => void {
    this.fixCancelListeners.add(listener)
    return () => this.fixCancelListeners.delete(listener)
  }

  private announce(terminal: string, connected: boolean): void {
    for (const listener of [...this.connectionListeners]) {
      try {
        listener(terminal, connected)
      } catch (error) {
        console.warn(`[terminal-ai] a listener of the connections of the shells failed: ${errorName(error)}`)
      }
    }
  }

  /** For a new zsh of `terminal` with the integration: the socket to connect to and the shell's own token. */
  async admit(terminal: string, dir: string): Promise<AssistAdmission> {
    const socket = await this.socket.listen(dir)
    return { socket, token: this.socket.issue(terminal) }
  }

  /** The shell of `token` is gone. */
  revoke(token: string): void {
    this.socket.revoke(token)
  }

  /** True while the shell of `terminal` is connected. */
  connected(terminal: string): boolean {
    return this.socket.connected(terminal)
  }

  /** Sends `message` to the shell of `terminal`; a shell that is not connected is passed over (false). */
  push(terminal: string, message: MainMessage): boolean {
    return !this.closed && this.socket.send(terminal, message)
  }

  /** Closes the socket; for worfy's exit, so it is synchronous. */
  closeSync(): void {
    this.closed = true
    this.unsubscribe?.()
    this.unsubscribe = null
    for (const terminal of [...this.open.keys()]) this.abort(terminal)
    this.socket.closeSync()
  }

  // ---- the settings --------------------------------------------------------------------------------

  private settings(): Promise<SettingsSource | null> {
    this.source ??= this.options.settings().then(
      (source) => {
        if (this.closed) return null
        this.unsubscribe = source.subscribe(() => this.settingsChanged(source))
        return source
      },
      (error: unknown) => {
        // The shell keeps what it does without a `config`: the Suggestion from history.
        console.warn('[terminal-ai] the settings could not be read for the shells', error)
        this.source = null
        return null
      },
    )
    return this.source
  }

  /** A shell that just connected is told the settings. */
  private async greet(terminal: string): Promise<void> {
    const source = await this.settings()
    if (source === null) return
    const features = configFeatures(source.current())
    this.config ??= features.join(' ')
    this.push(terminal, { type: 'config', features })
  }

  /** The source calls on every change of the assist service's state; a `config` goes out only when it differs. */
  private settingsChanged(source: SettingsSource): void {
    const features = configFeatures(source.current())
    const config = features.join(' ')
    if (config === this.config) return
    this.config = config
    for (const terminal of this.socket.terminals()) this.push(terminal, { type: 'config', features })
  }

  // ---- the asks ------------------------------------------------------------------------------------

  private loadFeatures(): Promise<Map<string, ShellFeature>> {
    this.features ??= (async () => {
      const found = new Map<string, ShellFeature>()
      for (const [path, load] of Object.entries(this.options.features ?? featureModules).sort(([a], [b]) => a.localeCompare(b))) {
        try {
          const module = await load()
          if (!isShellFeature(module)) console.warn(`[terminal-ai] ${path} does not export a feature`)
          else if (found.has(module.feature)) console.warn(`[terminal-ai] ${path}: the feature ${module.feature} has a handler already`)
          else found.set(module.feature, module)
        } catch (error) {
          console.warn(`[terminal-ai] ${path} could not be loaded`, error)
        }
      }
      return found
    })()
    return this.features
  }

  private abort(terminal: string): void {
    const open = this.open.get(terminal)
    if (open === undefined) return
    this.open.delete(terminal)
    if (open.kept !== null) clearTimeout(open.kept.timer)
    open.abort.abort()
  }

  /** The connection of `terminal` ended with the ask `id` open: it waits ASK_KEPT_MS for the same ask. */
  private keep(terminal: string, id: number): void {
    const open = this.open.get(terminal)
    if (open === undefined || open.id !== id || open.kept !== null) return
    const timer = setTimeout(() => {
      if (this.open.get(terminal) === open) this.abort(terminal)
    }, ASK_KEPT_MS)
    open.kept = { timer, answers: [] }
  }

  private receive(terminal: string, message: ShellRequest): void {
    if (message.type === 'cancel') {
      if (message.id >= FIX_ID_FIRST) for (const listener of [...this.fixCancelListeners]) listener(terminal, message.id)
      else if (this.open.get(terminal)?.id === message.id) this.abort(terminal)
      return
    }
    const before = this.open.get(terminal)
    const kept = before?.kept ?? null
    if (before !== undefined && kept !== null && before.id === message.id && before.feature === message.feature && before.line === message.line) {
      // The same ask over the next connection: the one that is open goes on.
      clearTimeout(kept.timer)
      before.kept = null
      for (const answer of kept.answers) this.push(terminal, answer)
      return
    }
    // One ask per shell: a new one takes the place of the one before it.
    this.abort(terminal)
    const open: OpenAsk = { id: message.id, feature: message.feature, line: message.line, abort: new AbortController(), kept: null }
    this.open.set(terminal, open)
    void this.ask(terminal, message, open)
  }

  private async ask(terminal: string, message: Extract<ShellRequest, { type: 'ask' }>, open: OpenAsk): Promise<void> {
    const { id, feature } = message
    const { signal } = open.abort
    const send = (answer: MainMessage): boolean => {
      if (signal.aborted) return false
      if (open.kept === null) return this.push(terminal, answer)
      open.kept.answers.push(answer)
      return true
    }
    const reply: ShellReply = {
      show: (text) => send({ type: 'show', id, text }),
      status: (text) => send({ type: 'status', id, text }),
      insert: (text) => send({ type: 'insert', text }),
    }
    try {
      const handler = (await this.loadFeatures()).get(feature)
      // A feature whose module is not there yet: the shell hears nothing, as when the model has no answer.
      if (handler === undefined || signal.aborted) return
      await handler.ask({ terminal, id, line: message.line, signal }, reply, this.options.context)
    } catch (error) {
      // Only the name of the error: its message may quote the line.
      console.warn(`[terminal-ai] the feature ${feature} failed on an ask of ${terminal}: ${errorName(error)}`)
    }
  }
}
