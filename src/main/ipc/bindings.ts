// Handlers of the `bindings` domain (src/shared/ipc/bindings.ts): the manual Bindings of a Project
// (src/main/layout/bindings.ts) and the signals of Bindings in a Session's transcripts
// (src/main/claude-home/binding-signals.ts), or, for a Session of another Vendor, in its history
// (src/main/vendors/codex/binding.ts, worfy-multi-vendor ticket 41). A client (src/main/clients.ts) that asks for a
// Project's manual Bindings gets every later change of any Project's manual Bindings on
// `bindings.changed`, until it is destroyed.
//
// The signals a Linked machine reads, asked or pushed, carry the agent's text from the transcript: the
// `ticket claim` command and a skill's arguments. They are masked by the Session's Masking table and the
// Project's detectors (worfy-prompt-privacy ticket 10, HistoryMasker in src/main/agent/session/masking.ts);
// the Ticket and Epic a claim names stay, so the Linked machine binds the agent as before. Both come whole from the
// readers and are cut to their limits here, after masking for a Linked machine and as they are for a window.
import { resolve } from 'node:path'
import { ARGS_MAX, COMMAND_MAX, EMPTY_AGENT_SIGNALS, type AgentSignals } from '../../shared/binding/resolve'
import {
  bindingsChanged,
  bindingsGet,
  bindingsRemove,
  bindingsSet,
  bindingsSignals,
  bindingsSignalsPushed,
  bindingsUnwatchSignals,
  bindingsWatchSignals,
  type SessionBindingSignals,
} from '../../shared/ipc/bindings'
import { cutMasked, historyMaskers, type HistoryMasker, type HistoryMasking } from '../agent/session/masking'
import { BindingSignalReader } from '../claude-home/binding-signals'
import { ClaudeHomeRegistry, gitWorktrees, rootPath, type RegistryRoot } from '../claude-home/registry'
import { appAgentIndex } from '../claude-home/subagents'
import { clientOf, type Client } from '../clients'
import { isRemoteCall, projectRootOf } from '../link/caller'
import { bindingStore, type BindingStore } from '../layout/bindings'
import { projectStore } from '../projects/store'
import { pushHandlers, type PushCaller } from '../push/handlers'
import { appPush, type PushScheduler } from '../push/scheduler'
import { pushedTranscript, transcriptTopics } from '../push/transcripts'
import { claudeHomes } from '../storage/vendor-homes'
import { appCodexBindingSignals } from '../vendors/codex/binding'
import { appCodexSessions } from '../vendors/codex/sessions-on-canvas'
import { defineHandler, emit, type HandlerModule } from './index'

/** Finds a Session's transcript among a Project's folders; the app's registry, or a fake in tests. */
export type TranscriptFinder = Pick<ClaudeHomeRegistry, 'transcriptPath' | 'severalFolders'>

/**
 * The Binding signals of the Sessions of a Vendor that keeps no Claude transcript: those of its
 * Session `sessionId` of the Project at `root`, or null when the Vendor has no such Session. The
 * Session's Vendor is the one whose history names it, so no Vendor is named here.
 */
export interface VendorBindingSignals {
  session(root: string, sessionId: string): Promise<AgentSignals | null>
}

/**
 * `signals` with the claim's command and the skill's arguments masked by `masker`, then cut to their limits; without a
 * masker (a window of this Machine) only cut. The readers keep them whole (src/shared/binding/signals.ts).
 */
function maskedSignals(masker: HistoryMasker | null, signals: AgentSignals): AgentSignals {
  const { claim, skill } = signals
  const text = (each: string): string => (masker === null ? each : masker.text(each))
  return {
    ...signals,
    claim: claim === null ? null : { ...claim, command: cutMasked(text(claim.command), COMMAND_MAX) },
    skill: skill === null ? null : { ...skill, args: cutMasked(text(skill.args), ARGS_MAX) },
  }
}

/**
 * The handlers over a store, a transcript finder and a reader; tests pass their own. A call from a
 * Linked machine names the root of a Project of `projects` or one of its worktrees
 * (src/main/link/caller.ts), and gets the signals masked by `historyMasking` (null: as they are).
 */
export function bindingsHandlers(
  store: () => BindingStore,
  transcripts: () => TranscriptFinder,
  reader = new BindingSignalReader(),
  projects: () => readonly { readonly path: string }[] = () => projectStore().list(),
  vendors: () => readonly VendorBindingSignals[] = () => [],
  push: PushScheduler = appPush,
  historyMasking: () => Promise<HistoryMasking | null> = async () => null,
): HandlerModule {
  const subscribed = new WeakSet<Client>()
  const subscribe = (client: Client | undefined): void => {
    if (client === undefined || subscribed.has(client) || client.isDestroyed()) return
    subscribed.add(client)
    const unsubscribe = store().onChange((change) => {
      if (!client.isDestroyed()) emit(client, bindingsChanged, change)
    })
    client.once('destroyed', () => {
      unsubscribe()
      subscribed.delete(client)
    })
  }
  // A Claude home folder name stands for several paths: a Linked machine names a Project root
  // or one of its worktrees, not any folder inside (src/main/link/caller.ts, projectRootOf).
  // git runs at the real path the check answered, and the root is judged strictly; a window's
  // root is `local` (RegistryRoot), as in src/main/ipc/claude-home.ts.
  const rootOf = async (projectRoot: string, event: { readonly sender?: unknown }): Promise<RegistryRoot> => {
    const root = resolve(projectRoot)
    return isRemoteCall(event) ? { path: root, gitAt: await projectRootOf(event, root, projects, gitWorktrees, 'the Project root') } : { path: root, local: true }
  }
  const signalsOf = async (at: RegistryRoot, sessionId: string, path: string | null, caller: { readonly sender?: unknown }): Promise<SessionBindingSignals> => {
    // For a Linked machine: the masker of the Session's table, made after the read and saved at once (HistoryMasker).
    const masking = isRemoteCall(caller) ? await historyMasking() : null
    const masked = (answer: SessionBindingSignals, vendor: 'claude' | 'codex'): SessionBindingSignals => {
      const masker = masking === null ? null : historyMaskers(masking, rootPath(at))({ vendor, id: sessionId })
      const out = { ...answer, session: maskedSignals(masker, answer.session), subagents: answer.subagents.map((each) => ({ ...each, signals: maskedSignals(masker, each.signals) })) }
      masker?.save()
      return out
    }
    if (path !== null) return masked({ found: true, ...(await reader.session(path)) }, 'claude')
    // No Claude transcript: a Session of another Vendor, from its history (its Subagents are not read).
    for (const vendor of vendors()) {
      const session = await vendor.session(rootPath(at), sessionId)
      // shortcut: masked by the Codex table, Codex being the one Vendor here besides Claude Code; redo with the Vendor named by VendorBindingSignals when a second one is added.
      if (session !== null) return masked({ found: true, session, subagents: [] }, 'codex')
    }
    return { found: false, session: EMPTY_AGENT_SIGNALS, subagents: [] }
  }
  const signals = pushHandlers<{ projectRoot: string; sessionId: string }, SessionBindingSignals>(push, {
    channel: bindingsWatchSignals.name,
    source: ({ projectRoot, sessionId }, caller: PushCaller) => {
      const transcript = pushedTranscript((at) => transcripts().transcriptPath(at, sessionId), () => transcripts().severalFolders())
      let path: string | null = null
      return {
        topics: transcriptTopics(sessionId),
        read: async (fresh) => {
          const at = await rootOf(projectRoot, caller)
          path = await transcript.path(at, fresh)
          return signalsOf(at, sessionId, path, caller)
        },
        allowed: () => rootOf(projectRoot, caller),
        // The history of a Session of another Vendor is read from its process: never for nothing.
        pace: ({ found }) => ({ safetyMs: found && path === null ? Infinity : transcript.safetyMs() }),
      }
    },
    send: (target, input, update) => emit(target, bindingsSignalsPushed, { ...input, ...update }),
  })
  return [
    defineHandler(bindingsGet, ({ projectId }, { event }) => {
      subscribe(clientOf(event))
      return store().get(projectId)
    }),
    defineHandler(bindingsSet, ({ projectId, sessionId, agentId, target }) => store().set(projectId, { sessionId, agentId }, target)),
    defineHandler(bindingsRemove, ({ projectId, sessionId, agentId }) => store().remove(projectId, { sessionId, agentId })),
    defineHandler(bindingsSignals, async ({ projectRoot, sessionId }, { event }) => {
      const at = await rootOf(projectRoot, event)
      return signalsOf(at, sessionId, await transcripts().transcriptPath(at, sessionId), event)
    }),
    defineHandler(bindingsWatchSignals, signals.watch),
    defineHandler(bindingsUnwatchSignals, signals.unwatch),
  ]
}

let registry: ClaudeHomeRegistry | undefined

const appRegistry = (): ClaudeHomeRegistry => (registry ??= new ClaudeHomeRegistry({ homes: claudeHomes }))

/** The app's Vendors other than Claude Code: Codex, over the list of Codex Sessions the windows show. */
const appVendors = (): readonly VendorBindingSignals[] => [appCodexBindingSignals(appCodexSessions((root) => appRegistry().roots({ path: root, local: true })))]

/** The Masking of the app's Sessions, for the signals a Linked machine reads; imported on its first call. */
const appHistoryMasking = (): Promise<HistoryMasking> => import('../agent/app-registry').then(({ appSessionMasking }) => appSessionMasking())

// The signals are read in the worker thread of the transcript index (worfy-perf ticket 04).
export default bindingsHandlers(bindingStore, appRegistry, new BindingSignalReader({ index: appAgentIndex }), undefined, appVendors, undefined, appHistoryMasking) satisfies HandlerModule
