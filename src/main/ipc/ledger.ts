// Handlers of the `ledger` domain (src/shared/ipc/ledger.ts): where the Limits of a Project went, from the app's one
// Limits ledger service (src/main/usage/service.ts). Read-only (ADR-0002, ADR-0005, ADR-0092): the transcripts, the
// Journals, limits.json and usage.json are only read, and nothing is stored.
//
// `project` and `read`: a window on a Linked machine reads the ledger of the Machine the Project is on.
import { ledgerRead } from '../../shared/ipc/ledger'
import type { LedgerCanvasSession, LedgerService } from '../usage/service'
import { defineHandler, type HandlerModule } from './index'

/** The handlers over a service; the app's (sharedLedger) when the module is loaded. */
export function ledgerHandlers(service: () => Promise<Pick<LedgerService, 'read'>>): HandlerModule {
  return [defineHandler(ledgerRead, async ({ projectId, scope }) => (await service()).read(projectId, scope))]
}

let shared: Promise<LedgerService> | undefined

/**
 * The app's service, made on first use: the Projects of the store, the Session Nodes of their Canvas (the
 * Orchestrator's marked), Autopilot's state for whether a Run goes on, the Codex history while Codex has a home on this
 * Machine, and the folders of the Assistant's Sessions and source checks, whose calls usage.json counts. Imported
 * lazily, so loading this module starts none of them.
 */
export function sharedLedger(): Promise<LedgerService> {
  shared ??= (async () => {
    const [{ existsSync }, { LedgerService }, { sharedAutopilot }, { projectStore }, { layoutStore }, { codexHistory }, { codexHomeOf }, { SESSION_NODE_KIND }, { ORCHESTRATOR_KIND }, { isArchived }, { dataRoot }, { assistantSessionDir }, { connectorCheckDir }] =
      await Promise.all([
        import('node:fs'),
        import('../usage/service'),
        import('./autopilot'),
        import('../projects/store'),
        import('../layout/store'),
        import('../vendors/codex/history'),
        import('../vendors/codex/account'),
        import('../../shared/ipc/sessions'),
        import('../../shared/ipc/orchestrator'),
        import('../../shared/layout/types'),
        import('../storage/paths'),
        import('../vendors/claude/assistant-session'),
        import('../vendors/claude/connector-check'),
      ])
    return new LedgerService({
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
      exclude: [assistantSessionDir(dataRoot()), connectorCheckDir(dataRoot())],
      codex: () => (existsSync(codexHomeOf()) ? codexHistory : null),
    })
  })()
  // A failed start is not kept: the next call tries again.
  shared.catch(() => {
    shared = undefined
  })
  return shared
}

export default ledgerHandlers(sharedLedger) satisfies HandlerModule
