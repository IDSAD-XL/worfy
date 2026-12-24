// Handlers of the `ledger` domain (src/shared/ipc/ledger.ts): where the Limits of a Project went, from the app's one
// Limits ledger service (src/main/usage/service.ts). The transcripts, the Journals, limits.json and usage.json are only
// read (ADR-0002); the one thing stored is the transcript index's state in `<WORFY_DATA_DIR>/usage-index/` (ADR-0005 and
// ADR-0092, the Amendments of 2026-12-01; src/main/usage/transcript-index/).
//
// `project` and `read`: a window on a Linked machine reads the ledger of the Machine the Project is on.
import { ledgerCache, ledgerRead } from '../../shared/ipc/ledger'
import { noteCalibration } from '../usage/last-calibration'
import type { LedgerCanvasSession, LedgerService } from '../usage/service'
import { defineHandler, type HandlerModule } from './index'

/** The handlers over a service; the app's (sharedLedger) when the module is loaded. */
export function ledgerHandlers(service: () => Promise<Pick<LedgerService, 'read' | 'cache'>>): HandlerModule {
  return [
    defineHandler(ledgerRead, async ({ projectId, scope }) => {
      const view = await (await service()).read(projectId, scope)
      // The Assistant's share of the week reads the last calibration (src/main/usage/last-calibration.ts).
      noteCalibration(view.calibration)
      return view
    }),
    // What the lines before a cache loss of a Session read (worfy-limits-ledger ticket 11).
    defineHandler(ledgerCache, async ({ projectId, session }) => (await service()).cache(projectId, session)),
  ]
}

let shared: Promise<LedgerService> | undefined

/**
 * The app's service, made on first use: the Projects of the store, the Session Nodes of their Canvas (the
 * Orchestrator's marked), the Bindings of the Canvas (the stored ones, the signals of the transcripts — a Codex
 * Session's from its thread — and the workflow model the Project's window watches), Autopilot's state for whether a
 * Run goes on, the Codex history while Codex has a home on this Machine, and the folders of the Assistant's Sessions
 * and source checks, whose calls usage.json counts. Imported lazily, so loading this module starts none of them.
 */
export function sharedLedger(): Promise<LedgerService> {
  shared ??= (async () => {
    const [
      { LedgerService, canvasBindings },
      { sharedAutopilot },
      { projectStore },
      { layoutStore },
      { codexHistory },
      { claudeHomes, codexThere },
      { SESSION_NODE_KIND },
      { ORCHESTRATOR_KIND },
      { isArchived },
      { dataRoot },
      { ownSessionFolders },
      { connectorCheckDir },
      { bindingStore },
      { BindingSignalReader },
      { ClaudeHomeRegistry },
      { workflowHub },
      { bindingWorkflowOf },
      { appCodexBindingSignals },
      { appCodexSessions },
      { appTranscriptIndex },
    ] = await Promise.all([
      import('../usage/service'),
      import('./autopilot'),
      import('../projects/store'),
      import('../layout/store'),
      import('../vendors/codex/history'),
      import('../storage/vendor-homes'),
      import('../../shared/ipc/sessions'),
      import('../../shared/ipc/orchestrator'),
      import('../../shared/layout/types'),
      import('../storage/paths'),
      import('../storage/own-sessions'),
      import('../vendors/claude/connector-check'),
      import('../layout/bindings'),
      import('../claude-home/binding-signals'),
      import('../claude-home/registry'),
      import('./workflow'),
      import('../../shared/binding/resolve'),
      import('../vendors/codex/binding'),
      import('../vendors/codex/sessions-on-canvas'),
      import('../usage/transcript-index/app-index'),
    ])
    // This Machine's own call (RegistryRoot), as the archiver's Bindings (src/main/index.ts, installAutoArchive).
    const local = (path: string) => ({ path, local: true })
    const registry = new ClaudeHomeRegistry({ homes: claudeHomes })
    // The signals are read in the worker thread of the transcript index (worfy-perf ticket 04).
    const reader = new BindingSignalReader({ index: appTranscriptIndex() })
    const codexBinding = appCodexBindingSignals(appCodexSessions((root) => registry.roots(local(root))))
    return new LedgerService({
      // The Project's transcripts and the other folders through the app's transcript index, in its worker thread
      // (worfy-polish ticket 193).
      index: appTranscriptIndex(),
      bindings: canvasBindings({
        stored: (projectId) => bindingStore().get(projectId).bindings,
        // The transcript the ledger's own readers found: none is looked up or opened here (worfy-perf ticket 09).
        signals: async (root, sessionId, transcript) => {
          if (transcript !== null) return reader.session(transcript)
          const session = await codexBinding.session(root, sessionId)
          return session === null ? null : { session, subagents: [] }
        },
        workflow: async (root) => bindingWorkflowOf((await workflowHub.model(root)) ?? undefined),
      }),
      projectRoot: (projectId) => projectStore().get(projectId).path,
      // The Session Nodes of the Canvas, the hidden and the archived ones too, as Work track reads them.
      canvas: async (projectId) =>
        layoutStore()
          .get(projectId)
          .layout.nodes.flatMap((node): LedgerCanvasSession[] => {
            const id = node.data.sessionId
            if ((node.kind !== SESSION_NODE_KIND && node.kind !== ORCHESTRATOR_KIND) || typeof id !== 'string' || id === '') return []
            const orchestrator = node.kind === ORCHESTRATOR_KIND
            const title = typeof node.data.title === 'string' && node.data.title.trim() !== '' ? node.data.title : orchestrator ? 'Orchestrator' : `Session ${id.slice(0, 4)}`
            return [{ id, title, hidden: node.hidden || isArchived(node), orchestrator }]
          }),
      running: (projectId, epic) => {
        const state = sharedAutopilot().state(projectId)
        return state.status !== 'stopped' && state.epic === epic
      },
      // At each question: the folder of the Assistant's Sessions has a real path to leave out only once it is made.
      exclude: () => [...ownSessionFolders(dataRoot()), connectorCheckDir(dataRoot())],
      codex: async () => ((await codexThere()) ? codexHistory : null),
    })
  })()
  // A failed start is not kept: the next call tries again.
  shared.catch(() => {
    shared = undefined
  })
  return shared
}

export default ledgerHandlers(sharedLedger) satisfies HandlerModule
