// Handlers of the `terminal` domain (src/shared/ipc/terminal.ts): the shells of Terminal Nodes, and those of
// Run at a code block (below).
//
// `terminal.open` starts a shell only for a Node of kind `terminal` that is in its Project's Layout, and
// always in the Project's root: the renderer names the Node, never a folder or a program (a command
// to type comes only from the fixed list of src/shared/ipc/terminal.ts, TERMINAL_COMMANDS, or, for the Terminal of
// a Vendor account's sign-in, from main itself: appTerminalNodeOpen, used by src/main/ipc/vendors.ts). Its shell
// ends when its Node is closed (terminal.close), when its Node leaves the Layout by any route,
// when its Project leaves the list, when the last client that opened it is destroyed, and when the
// app quits; the quit waits until every shell has exited.
//
// Every client that opened a shell (a window, or later a Linked machine's connection; the clients
// of src/main/clients.ts) gets its output, its exit and the start of a new shell. Which client's
// size the pty has is decided in the registry (src/main/terminal/pty.ts): the one that typed or
// clicked last (worfy-link ticket 05, ADR-0053).
//
// The shells of Terminal Nodes start with worfy's shell integration when they are zsh (worfy-terminal-ai
// ticket 01): its folder is made on the first zsh Terminal and removed when worfy exits. The
// modules of Terminal AI get the registry from terminalNodeRegistry(): the state of each shell and
// its events (prompt shown, command started, command finished).
//
// Those shells also reach main over the socket of Terminal AI (worfy-terminal-ai ticket 03): the
// link is made with the registry and closed when worfy exits; terminalShellLink() gives it to the
// modules that push a message to a shell.
//
// Run at a code block of a chat (worfy-polish ticket 208) starts its shells in the same registry, over the
// `terminal.snippet.*` channels: snippetHandlers() and sessionFolder() below, the terminals in
// src/main/terminal/snippets.ts.
import { stat } from 'node:fs/promises'
import { app } from 'electron'
import { agentEnv } from '../agent/env'
import { toEveryWindow } from '../broadcast'
import { clientOf, type Client } from '../clients'
import { layoutStore, type LayoutChange } from '../layout/store'
import { readProjectSettings } from '../projects/settings'
import { projectStore } from '../projects/store'
import { TerminalRegistry, terminalShellOptions, WINDOWS_CLOSE_BOUND_MS, type OpenResult, type ShellOption, type TerminalSink } from '../terminal/pty'
import { ShellIntegration } from '../terminal/shell-integration'
import { appSnippets, SnippetTerminals } from '../terminal/snippets'
import { ShellLink } from '../terminal-ai/shell-link'
import type { TerminalShellSetting } from '../../shared/projects/action-templates'
import {
  TERMINAL_NODE_KIND,
  terminalClose,
  terminalExit,
  terminalInput,
  terminalOpen,
  terminalOutput,
  terminalResize,
  terminalRunning,
  terminalShells,
  terminalSnippetAttach,
  terminalSnippetChanged,
  terminalSnippetClose,
  terminalSnippetInput,
  terminalSnippetList,
  terminalSnippetOutput,
  terminalSnippetResize,
  terminalSnippetRun,
  terminalSnippetStop,
  terminalStarted,
  terminalTakeSize,
} from '../../shared/ipc/terminal'
import { defineHandler, emit, type HandlerModule } from './index'

/** One shell per Terminal Node of a Project. */
export function terminalKey(projectId: string, nodeId: string): string {
  return JSON.stringify([projectId, nodeId])
}

/** Sends a terminal's output, exit and new start to a client, as long as the client is alive. */
function clientSink(client: Client, projectId: string, nodeId: string): TerminalSink {
  const alive = () => !client.isDestroyed()
  return {
    output: (data, end) => {
      if (alive()) emit(client, terminalOutput, { projectId, nodeId, data, end })
    },
    exit: (exitCode, signal, pid) => {
      // A shell of Windows that ended before it got its pid has none to name.
      if (alive()) emit(client, terminalExit, { projectId, nodeId, exitCode, signal, ...(pid > 0 ? { pid } : {}) })
    },
    started: (pid) => {
      if (alive()) emit(client, terminalStarted, { projectId, nodeId, pid })
    },
  }
}

export interface TerminalDeps {
  registry: () => TerminalRegistry
  /** The Project's root folder; throws for a Project that is not in the list. */
  projectRoot: (projectId: string) => string
  /** True when the Project's Layout has a Node of kind `terminal` with this id. */
  isTerminalNode: (projectId: string, nodeId: string) => boolean
  /**
   * Which shell the Project's settings ask for on Windows (worfy-windows ticket 10); undefined when
   * they name none. The registry asks only on Windows and only when it starts a shell: a running
   * shell keeps the one it has, and elsewhere the settings are not read for a Terminal at all.
   */
  shellSetting?: (projectId: string) => TerminalShellSetting | undefined
  /** The shells there are to choose from on this Machine; none when left out. */
  shells?: () => Promise<ShellOption[]>
}

/**
 * What opens the shell of a Terminal Node: `terminal.open`, and the Terminal of a Vendor account's sign-in, which
 * main opens over the `local` channel vendors.openSignInTerminal (worfy-accounts ticket 04) with a command main
 * chose and the account's folder in `env`.
 */
export interface TerminalNodeOpen {
  projectId: string
  nodeId: string
  cols: number
  rows: number
  restart?: boolean | undefined
  /** Typed into the shell once it has started; only when this call starts it. */
  command?: string | undefined
  /** Variables on top of the login shell's environment; only when this call starts the shell. */
  env?: Readonly<Record<string, string>> | undefined
}

/** Opens the shell of a Terminal Node for the client of `event`; the steps of terminal.open. */
export type TerminalNodeOpener = (event: { readonly sender?: unknown }, request: TerminalNodeOpen) => Promise<OpenResult>

/** The opener of the shells of Terminal Nodes over `deps`: a client leaves every shell it opened when it is destroyed. */
export function terminalNodeOpener(deps: TerminalDeps): TerminalNodeOpener {
  const watched = new WeakSet<Client>()
  const leave = (client: Client): void =>
    void deps
      .registry()
      .leave(client)
      .catch((error: unknown) => console.warn('[terminal] closing the terminals of a closed client failed', error))
  /** A client leaves every terminal it opened when it is destroyed; one listener per client. */
  const watch = (client: Client): void => {
    if (watched.has(client)) return
    watched.add(client)
    client.once('destroyed', () => leave(client))
  }
  return async (event, { projectId, nodeId, cols, rows, restart, command, env }) => {
    const client = clientOf(event)
    if (client === undefined) throw new Error('terminal.open needs the client that calls it')
    // A destroyed client would never leave: its `destroyed` has already come.
    if (client.isDestroyed()) throw new Error('the client is gone')
    const cwd = deps.projectRoot(projectId)
    if (!deps.isTerminalNode(projectId, nodeId)) throw new Error(`${nodeId} is not a Terminal Node of ${projectId}`)
    watch(client)
    // The shell comes from the settings of the Project, never from the renderer.
    const shell = () => deps.shellSetting?.(projectId)
    const result = await deps.registry().open(terminalKey(projectId, nodeId), { cwd, cols, rows, restart, command, env, shell }, client, clientSink(client, projectId, nodeId))
    // Destroyed while the shell was starting: its `destroyed` may have come before it subscribed.
    if (client.isDestroyed()) leave(client)
    return result
  }
}

/** The handlers over a registry; tests pass their own registry, Projects and Layout. */
export function terminalHandlers(deps: TerminalDeps, open: TerminalNodeOpener = terminalNodeOpener(deps)): HandlerModule {
  return [
    defineHandler(terminalOpen, ({ projectId, nodeId, cols, rows, restart, command }, { event }) => open(event, { projectId, nodeId, cols, rows, restart, command })),
    defineHandler(terminalShells, async () => (await deps.shells?.()) ?? []),
    defineHandler(terminalInput, ({ projectId, nodeId, data, reply, view }, { event }) => {
      deps.registry().write(terminalKey(projectId, nodeId), data, clientOf(event), { reply: reply === true, ...(view === undefined ? {} : { view }) })
    }),
    defineHandler(terminalResize, ({ projectId, nodeId, cols, rows }, { event }) => {
      deps.registry().resize(terminalKey(projectId, nodeId), cols, rows, clientOf(event))
    }),
    defineHandler(terminalTakeSize, ({ projectId, nodeId, cols, rows }, { event }) => {
      deps.registry().takeSize(terminalKey(projectId, nodeId), cols, rows, clientOf(event))
    }),
    defineHandler(terminalRunning, ({ projectId, nodeId }) => deps.registry().whatRuns(terminalKey(projectId, nodeId))),
    defineHandler(terminalClose, async ({ projectId, nodeId }) => {
      await deps.registry().close(terminalKey(projectId, nodeId))
    }),
  ]
}

/** The handlers of Run at a code block of a chat over its terminals; tests pass their own. */
export function snippetHandlers(snippets: () => SnippetTerminals): HandlerModule {
  return [
    defineHandler(terminalSnippetRun, ({ command, cols, rows, ...ref }) => snippets().run(ref, command, { cols, rows })),
    defineHandler(terminalSnippetAttach, ({ cols, rows, ...ref }) => snippets().attach(ref, { cols, rows })),
    defineHandler(terminalSnippetInput, ({ data, reply, ...ref }) => snippets().input(ref, data, { reply: reply === true })),
    defineHandler(terminalSnippetResize, ({ cols, rows, ...ref }) => snippets().resize(ref, { cols, rows })),
    defineHandler(terminalSnippetStop, (ref) => snippets().stop(ref)),
    defineHandler(terminalSnippetClose, (ref) => snippets().close(ref)),
    defineHandler(terminalSnippetList, ({ projectId, sessionId }) => snippets().list(projectId, sessionId)),
  ]
}

/** What main knows of the Sessions of a Project, for the folder Run starts in. */
export interface SessionFolders {
  projectRoot(projectId: string): string
  /** The folder a Session worfy runs now is in; undefined for one it does not run. */
  running(projectId: string, sessionId: string): string | undefined
  /** The Session as the Claude home or the Layout records it, with its folder when it names one; undefined for none. */
  recorded(projectId: string, root: string, sessionId: string): Promise<{ cwd?: string | undefined } | undefined>
  isDirectory(path: string): Promise<boolean>
}

/** The folder of a Session: where it runs (a worktree or the Project's root), else the folder it recorded. Never a guess. */
export async function sessionFolder(folders: SessionFolders, projectId: string, sessionId: string): Promise<string> {
  const root = folders.projectRoot(projectId)
  let cwd = folders.running(projectId, sessionId)
  if (cwd === undefined) {
    const recorded = await folders.recorded(projectId, root, sessionId)
    if (recorded === undefined) throw new Error('This is no Session of the Project')
    if (recorded.cwd === undefined) throw new Error('The folder of the Session is not known')
    cwd = recorded.cwd
  }
  if (!(await folders.isDirectory(cwd))) throw new Error(`The folder of the Session is gone: ${cwd}`)
  return cwd
}

/** Ends the shell of a Terminal Node that left the Layout, whoever removed it. */
export function closeRemovedNode(registry: TerminalRegistry, change: Pick<LayoutChange, 'projectId' | 'op'>): Promise<void> {
  return change.op.op === 'remove' ? registry.close(terminalKey(change.projectId, change.op.id)) : Promise.resolve()
}

/** Ends the shells of Projects no longer in the list. */
export function closeRemovedProjects(registry: TerminalRegistry, projectIds: ReadonlySet<string>): Promise<void> {
  return registry.closeWhere((key) => {
    const [projectId] = JSON.parse(key) as [string, string]
    return !projectIds.has(projectId)
  })
}

/** How long quitting waits for the shells to exit: longer than their own SIGKILL grace period. */
export const QUIT_WAIT_MS = 3000
/** The same on Windows: longer than the upper bound of closing a Terminal there. */
export const WINDOWS_QUIT_WAIT_MS = WINDOWS_CLOSE_BOUND_MS + 1000

/** What the registry is wired to: the Layout, the list of Projects and the app quitting. */
export interface RegistryWiring {
  layout: { onChange(listener: (change: Pick<LayoutChange, 'projectId' | 'op'>) => void): unknown }
  projects: { onChange(listener: () => void): unknown; list(): readonly { id: string }[] }
  app: { on(event: 'will-quit', listener: (event: { preventDefault(): void }) => void): unknown; quit(): void }
  /** QUIT_WAIT_MS by default, WINDOWS_QUIT_WAIT_MS on Windows. */
  quitWaitMs?: number
  /** The system worfy runs on; that of this process by default. */
  platform?: NodeJS.Platform
}

/**
 * Ends the shells when what owns them goes: their Node leaving the Layout, their Project leaving
 * the list, the app quitting. Quitting waits for the shells to exit (at most `quitWaitMs`), then
 * quits again, and that one quit is not held back, whatever is still closing: a wait that was cut
 * is logged, since what the shells started may be left running. A will-quit that comes during the
 * wait is held back with the first; the one quit after the wait is for both.
 */
export function wireRegistry(registry: TerminalRegistry, wiring: RegistryWiring): void {
  const warn = (what: string) => (error: unknown) => console.warn(`[terminal] ${what} failed`, error)
  // A Terminal Node removed from the Layout, by the Node's close button or any other route,
  // takes its shell with it.
  wiring.layout.onChange((change) => void closeRemovedNode(registry, change).catch(warn('closing the shell of a removed Node')))
  // A Project removed from the list takes its shells with it.
  wiring.projects.onChange(
    () => void closeRemovedProjects(registry, new Set(wiring.projects.list().map((project) => project.id))).catch(warn('closing the shells of a removed Project')),
  )
  const waitMs = wiring.quitWaitMs ?? ((wiring.platform ?? process.platform) === 'win32' ? WINDOWS_QUIT_WAIT_MS : QUIT_WAIT_MS)
  let waiting = false
  let waited = false
  wiring.app.on('will-quit', (event) => {
    // The quit this handler asked for after its wait: it goes through, once.
    if (waited) {
      waited = false
      return
    }
    if (registry.size === 0) return
    event.preventDefault()
    if (waiting) return
    waiting = true
    let cut = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        cut = true
        resolve()
      }, waitMs)
    })
    void Promise.race([registry.closeAll(), timeout]).finally(() => {
      clearTimeout(timer)
      if (cut) console.warn(`[terminal] quitting after ${waitMs} ms with ${registry.size} shells still closing: what they started may be left running`)
      // On a later turn of the event loop: Electron ignores app.quit() until its `will-quit` dispatch has returned, and
      // a close that finds nothing to wait for may settle before that (worfy-polish ticket 608).
      setTimeout(() => {
        waiting = false
        // Set only now: a shell that is still closing would otherwise hold back every quit from here on.
        waited = true
        wiring.app.quit()
      }, 0)
    })
  })
}

let appRegistry: TerminalRegistry | null = null
let appShellLink: ShellLink | null = null

/** The assist service of Terminal AI, loaded when a shell first needs it: nothing of it starts with a Terminal. */
const assistService = async () => (await import('../terminal-ai/assist')).appAssist()

/** The app's registry, made on first use, wired to the Layout, the Projects and quitting. */
function sharedRegistry(): TerminalRegistry {
  if (appRegistry !== null) return appRegistry
  const integration = new ShellIntegration()
  // The socket of Terminal AI goes into the same folder; its server starts with the first zsh Terminal.
  const link: ShellLink = new ShellLink({
    settings: async () => {
      const assist = await assistService()
      return { current: () => assist.state().settings, subscribe: (listener) => assist.subscribe(() => listener()) }
    },
    context: { shellState: (terminal) => registry.shellState(terminal), assist: assistService },
  })
  // Synchronous, so it runs however worfy exits; the shells have ended by then, unless the wait of the quit was cut.
  process.once('exit', () => {
    link.closeSync()
    integration.disposeSync()
  })
  const registry: TerminalRegistry = new TerminalRegistry({ env: async () => (await agentEnv()).env, integration, assist: link })
  wireRegistry(registry, { layout: layoutStore(), projects: projectStore(), app })
  appRegistry = registry
  appShellLink = link
  return registry
}

/** The registry of the Terminal Nodes' shells, for the modules of Terminal AI: shellState() and onShellEvent(). */
export function terminalNodeRegistry(): TerminalRegistry {
  return sharedRegistry()
}

/**
 * The link to the zsh of the Terminal Nodes, for the modules of Terminal AI that start in main
 * rather than with an `ask` of the shell (Fix): push(terminalKey(…), message).
 */
export function terminalShellLink(): ShellLink {
  sharedRegistry()
  if (appShellLink === null) throw new Error('the link to the shells was not made')
  return appShellLink
}

/** The app's Sessions, loaded at the first Run: nothing of the agents starts with a Terminal. */
async function appFolders(): Promise<SessionFolders> {
  const [{ knownSessions, sharedNodeSessions }, { sharedOrchestrators }] = await Promise.all([import('../agent/app-node-sessions'), import('../agent/app-orchestrators')])
  return {
    projectRoot: (projectId) => projectStore().get(projectId).path,
    running: (projectId, sessionId) => {
      // The Node's view follows the folder the agent reports. That of a closed one may be the root, not its folder.
      const view = sharedNodeSessions()
        .list(projectId)
        .find((each) => each.state !== 'closed' && (each.sessionId === sessionId || each.sdkSessionId === sessionId))
      if (view !== undefined) return view.cwd
      const orchestrator = sharedOrchestrators().liveSession(projectId)
      return orchestrator !== null && (orchestrator.id === sessionId || orchestrator.sdkId === sessionId) ? orchestrator.cwd : undefined
    },
    recorded: async (projectId, root, sessionId) => {
      // As Resume learns it (src/main/agent/app-node-sessions.ts): the Node of a Session says whose it is, not its folder.
      const node = layoutStore()
        .get(projectId)
        .layout.nodes.find((each) => each.data.sessionId === sessionId)
      for (const vendor of node?.data.vendor === 'codex' ? (['codex'] as const) : (['claude', 'codex'] as const)) {
        const { live, history } = await knownSessions(vendor, { path: root, local: true })
        const known = [...live, ...history].find((each) => each.sessionId === sessionId)
        if (known !== undefined) return known
      }
      return undefined
    },
    isDirectory: async (path) => (await stat(path).catch(() => null))?.isDirectory() === true,
  }
}

function makeSnippets(): SnippetTerminals {
  const snippets = new SnippetTerminals({
    registry: sharedRegistry,
    folder: async (projectId, sessionId) => sessionFolder(await appFolders(), projectId, sessionId),
    shell: (projectId) => readProjectSettings(projectStore().dataDir(projectId)).terminalShell,
    output: (payload) => toEveryWindow((target) => emit(target, terminalSnippetOutput, payload)),
    changed: (projectId, sessionId, terminals) => toEveryWindow((target) => emit(target, terminalSnippetChanged, { projectId, sessionId, terminals })),
  })
  projectStore().onChange(() => snippets.keepProjects(new Set(projectStore().list().map((project) => project.id))))
  return snippets
}

const sharedSnippets = (): SnippetTerminals => appSnippets(makeSnippets)

const appTerminalDeps: TerminalDeps = {
  registry: sharedRegistry,
  projectRoot: (projectId) => projectStore().get(projectId).path,
  isTerminalNode: (projectId, nodeId) =>
    layoutStore()
      .get(projectId)
      .layout.nodes.some((node) => node.id === nodeId && node.kind === TERMINAL_NODE_KIND),
  shellSetting: (projectId) => readProjectSettings(projectStore().dataDir(projectId)).terminalShell,
  shells: async () => terminalShellOptions((await agentEnv()).env),
}

/** The app's opener of Terminal Node shells: terminal.open's, and the one of the Terminal of a sign-in (src/main/ipc/vendors.ts). */
export const appTerminalNodeOpen: TerminalNodeOpener = terminalNodeOpener(appTerminalDeps)

export default [...terminalHandlers(appTerminalDeps, appTerminalNodeOpen), ...snippetHandlers(sharedSnippets)] satisfies HandlerModule
