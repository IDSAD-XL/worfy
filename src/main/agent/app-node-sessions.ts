// The app's Sessions of Session Nodes (node-sessions.ts, ticket 18), made on first use. They run in
// the app's registry (app-registry.ts), so `agent.send`, `agent.interrupt` and `agent.close` reach
// them too, and they stop with every other Session when the app quits. Like the Orchestrator, they
// belong to the app rather than to a window: their events and views go to every window.
//
// Each Node's Session runs on its Vendor's driver (worfy-multi-vendor ticket 23); New session takes the
// Project's `defaultVendor` from its settings when it names no Vendor. Closing or archiving a Product Session's
// Node gives the save signal of its Project (src/main/product/save-signal.ts, worfy-product-session ticket 04), and the
// windows hear when nothing was sent though files may wait to be saved (`product.notSaved`, worfy-polish ticket 453).
// Each Product Session has a narrator (app-narrator.ts, ticket 32).
import { stat } from 'node:fs/promises'
import { productNotSaved } from '../../shared/ipc/product'
import { sessionsChanged, type SessionNodeView } from '../../shared/ipc/sessions'
import type { VendorId } from '../../shared/vendors/vendor'
import { toEveryWindow } from '../broadcast'
import { ClaudeHomeRegistry, rootPath, type RegistryRoot } from '../claude-home/registry'
import { bindingStore } from '../layout/bindings'
import { layoutStore } from '../layout/store'
import { appMaskingStore } from '../masking/store'
import { readProjectSettings } from '../projects/settings'
import { appSaveSignal, unsentAnswer } from '../product/save-signal'
import { projectStore } from '../projects/store'
import { claudeHomeFolders } from '../storage/vendor-homes'
import { appCodexSessions } from '../vendors/codex/sessions-on-canvas'
import { vendorDriver } from '../vendors/registry'
import { sharedRegistry, tellLiveSessions } from './app-registry'
import { appNarrator } from './app-narrator'
import { everyClientSink, maskedQuote, sendToClients, textForLinked, viewForLinked } from './client-events'
import { appNextConversation } from './next-conversation'
import { NodeSessions, signInRefusal, type KnownSessions } from './node-sessions'
import { appSessionAccount } from './project-limits'
import { SessionSettingsStore } from './session-settings'

let shared: NodeSessions | null = null

/** Who hears each view published, besides the windows: the hub of Asks (src/main/asks/app.ts, worfy-project-panel ticket 08). */
const viewListeners = new Set<(view: SessionNodeView) => void>()

/** Calls the listener with each view of a Session Node published from now on; answers the unsubscribe. */
export function onSessionNodeView(listener: (view: SessionNodeView) => void): () => void {
  viewListeners.add(listener)
  return () => void viewListeners.delete(listener)
}

/**
 * A Session Node's view as a Linked machine gets it (worfy-polish ticket 272): the error the Session stopped with, and why
 * a restart cut it off, masked.
 */
export const nodeViewForLinked = (view: SessionNodeView): SessionNodeView => viewForLinked(sharedRegistry(), { id: view.sdkSessionId ?? view.sessionId, cwd: view.cwd }, view)

type VendorSessions = (projectRoot: RegistryRoot) => Promise<KnownSessions>
let sources: { claude: ClaudeHomeRegistry; known: Record<VendorId, VendorSessions> } | null = null

/** One registry of the Claude home: an unchanged transcript is read once. */
function sessionSources(): { claude: ClaudeHomeRegistry; known: Record<VendorId, VendorSessions> } {
  if (sources === null) {
    const claude = new ClaudeHomeRegistry({ homes: claudeHomeFolders })
    sources = { claude, known: vendorSessions(claude) }
  }
  return sources
}

/** What `vendor` knows of a Project's Sessions, as the rule of Resume learns it: for Run at a code block (worfy-polish ticket 208). */
export function knownSessions(vendor: VendorId, projectRoot: RegistryRoot): Promise<KnownSessions> {
  return sessionSources().known[vendor](projectRoot)
}

/**
 * The Vendors whose sign-in the first-run check already demands (spec decision 6: the first release
 * needs Claude Code): New session does not start a process of theirs only to ask it again.
 */
const SIGNED_IN_AT_FIRST_RUN: ReadonlySet<VendorId> = new Set(['claude'])

/**
 * Where the rule of Resume learns what each Vendor knows of a Project's Sessions. Claude Code: the
 * Claude home, its live processes and transcripts. Codex: its driver's history of the Project's root and
 * worktrees, the cwd of each thread — the list the Canvas shows (worfy-multi-vendor ticket 27), asked of
 * Codex again only when it is older than CODEX_SESSIONS_POLL_MS; which thread still runs in a terminal
 * Codex does not tell (spec decision 9).
 */
function vendorSessions(claude: ClaudeHomeRegistry): Record<VendorId, VendorSessions> {
  const codex = appCodexSessions((root) => claude.roots({ path: root, local: true }))
  return {
    claude: (projectRoot) => claude.sessions(projectRoot),
    codex: async (projectRoot) => {
      const threads = await codex.settled(rootPath(projectRoot))
      const elsewhere = await codex.elsewhere(rootPath(projectRoot))
      return { live: [], history: threads.map((thread) => ({ sessionId: thread.id, ...(thread.cwd === null ? {} : { cwd: thread.cwd }) })), ...(elsewhere === null ? {} : { elsewhere }) }
    },
  }
}

/** Gives the save signal of a Project whose Product Session ended, and tells every client and the log why when nothing was sent. */
async function saveOfEnded(projectId: string): Promise<void> {
  const answer = unsentAnswer(await appSaveSignal().signal(projectId))
  if (answer === null) return
  console.warn(`[product] a Product Session of ${projectId} ended, and its files may not be saved: ${answer}`)
  // The reason may quote git or the Harness: a Linked machine gets it masked by the settings of the Project.
  const linked = (): string => textForLinked(sharedRegistry(), { id: null, cwd: projectStore().find(projectId)?.path ?? null }, (mask) => maskedQuote(mask, answer))
  sendToClients(toEveryWindow, productNotSaved, { projectId, answer }, () => ({ projectId, answer: linked() }))
}

/** The app's Node Sessions, made on first use. */
export function sharedNodeSessions(): NodeSessions {
  if (shared === null) {
    const { claude } = sessionSources()
    shared = new NodeSessions({
      layout: layoutStore(),
      projectPath: (projectId) => projectStore().get(projectId).path,
      defaultVendor: (projectId) => readProjectSettings(projectStore().dataDir(projectStore().get(projectId).id)).defaultVendor,
      vendorRefusal: signInRefusal((vendor) => vendorDriver(vendor).account, { trusted: SIGNED_IN_AT_FIRST_RUN }),
      vendorSessions: knownSessions,
      // The Project's Vendor account, recorded by its Sessions and checked before every resume (worfy-accounts ticket 06).
      account: appSessionAccount,
      registry: sharedRegistry(),
      // The same file as the Orchestrators' (app-orchestrators.ts): one per Project, keyed by Node id.
      settings: new SessionSettingsStore((projectId) => projectStore().dataDir(projectStore().get(projectId).id)),
      bindings: bindingStore(),
      nextConversation: appNextConversation,
      claude: (projectRoot) => claude.sessions(projectRoot),
      isDirectory: async (path) => (await stat(path).catch(() => null))?.isDirectory() === true,
      broadcast: everyClientSink(toEveryWindow),
      publish: (view) => {
        // Whose Session it is, for live-sessions.json (worfy-continuity ticket 03).
        tellLiveSessions((live) => live.node(view))
        sendToClients(toEveryWindow, sessionsChanged, view, () => nodeViewForLinked(view))
        for (const listener of viewListeners) {
          try {
            listener(view)
          } catch (error) {
            console.warn('[sessions] a listener of Session Node views failed', error)
          }
        }
      },
      restartSettled: (projectId, nodeId, rest, run) =>
        tellLiveSessions((live) => {
          if (!run) return rest ? live.keep(projectId, nodeId, true) : live.release(projectId, nodeId)
          // Refused, it waits on as it is.
          if (!rest) live.releaseRun(projectId, nodeId)
        }),
      restartAge: (projectId, nodeId, run) => {
        let at: number | null = null
        tellLiveSessions((live) => {
          at = live.leftAt(projectId, nodeId, run)
        })
        return at
      },
      productEnded: (projectId) => void saveOfEnded(projectId),
      narrator: (emit) => appNarrator(emit),
      fork: { copier: (vendor) => vendorDriver(vendor).history.fork, live: (sessionId) => sharedRegistry().find(sessionId), tables: appMaskingStore() },
    })
  }
  return shared
}
