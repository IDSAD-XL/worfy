// Handlers of the `ticketPath` domain (src/shared/ipc/ticket-path.ts; worfy-ticket-path ticket 03): the path of a Ticket
// from the app's one reader of Tickets' lives (src/main/flight-recorder/ticket-path-reader.ts). Read-only (ADR-0002,
// ADR-0005): gh, git and the marks files are only read.
//
// A window on a Linked machine reaches these channels while "Linked machines can work with my Projects" is on
// (`project`, `read`) and asks a path the same way a window of this Machine does (the spec, story 14). A client that
// opens a Project is held like a window's (ClientHolders): when it is gone, or access goes off and the link destroys it,
// it watches no Project any more, and the reader polls a Project only while some client watches it. The gh budget of
// the polls is the reader's, one for every Project together: the quota is one per account.
import { ticketPathChanged, ticketPathClose, ticketPathGet, ticketPathOpen, type TicketPathStateWire } from '../../shared/ipc/ticket-path'
import { ClientHolders, clientOf, type Client, type ClientId } from '../clients'
import { appNow } from '../clock'
import type { TicketPathReader, TicketPathState } from '../flight-recorder/ticket-path-reader'
import type { ProjectLayout } from '../workflow/folder'
import { defineHandler, emit, type HandlerModule } from './index'

/** What the handlers need of the reader. */
export type TicketPathService = Pick<TicketPathReader, 'lookup' | 'get' | 'watch' | 'subscribe'>

/** A state as the channel carries it: a path of no Run has no part of a Journal. */
const wire = (state: TicketPathState): TicketPathStateWire => (state.state === 'read' ? { ...state, path: { ...state.path, journal: null } } : state)

/** The handlers over a reader; the app's (sharedTicketPathReader) when the module is loaded. */
export function ticketPathHandlers(service: () => Promise<TicketPathService>): HandlerModule {
  /** The Projects each client watches, with the stop of each watch. */
  const opened = new Map<ClientId, { client: Pick<Client, 'isDestroyed' | 'send'>; projects: Map<string, () => void> }>()
  const holders = new ClientHolders((id) => {
    const held = opened.get(id)
    opened.delete(id)
    for (const stop of held?.projects.values() ?? []) stop()
  })
  // One listener on the reader for every client: each path read goes to the clients that watch its Project.
  let listening: Promise<unknown> | null = null
  const listen = (reader: TicketPathService): Promise<unknown> =>
    (listening ??= Promise.resolve(
      reader.subscribe((projectId, ticket, state) => {
        for (const { client, projects } of opened.values()) {
          if (projects.has(projectId) && !client.isDestroyed()) emit(client, ticketPathChanged, { projectId, ticket, state: wire(state) })
        }
      }),
    ))
  /** The reader with the listener on it. `open` and `close` both wait for it alike, so they act in the order they came. */
  const listened = async (): Promise<TicketPathService> => {
    const reader = await service()
    await listen(reader)
    return reader
  }
  return [
    defineHandler(ticketPathGet, async ({ projectId, epic, num, retry }) => {
      const reader = await service()
      const ref = await reader.lookup(projectId, epic, num)
      if (ref === null) return { state: 'failed', reason: `no Ticket ${epic}/${String(num).padStart(2, '0')} in the workflow of the Project`, at: appNow() }
      return wire(reader.get(projectId, ref, { retry: retry === true }))
    }),
    defineHandler(ticketPathOpen, async ({ projectId }, { event }) => {
      const client = clientOf(event)
      if (client === undefined) throw new Error('ticketPath.open: the call came from no client')
      if (!holders.hold(client)) throw new Error('ticketPath.open: the client is gone')
      const reader = await listened()
      // The client may be gone while the reader was made.
      if (client.isDestroyed()) throw new Error('ticketPath.open: the client is gone')
      const held = opened.get(client.id) ?? { client, projects: new Map<string, () => void>() }
      opened.set(client.id, held)
      if (!held.projects.has(projectId)) held.projects.set(projectId, reader.watch(projectId))
      return { watching: true }
    }),
    defineHandler(ticketPathClose, async ({ projectId }, { event }) => {
      const client = clientOf(event)
      if (client === undefined) return { closed: false }
      // An open before it may still wait for the reader: a close that went ahead would leave its watch for good.
      await listened()
      const held = opened.get(client.id)
      const stop = held?.projects.get(projectId)
      if (held === undefined || stop === undefined) return { closed: false }
      stop()
      held.projects.delete(projectId)
      return { closed: true }
    }),
  ]
}

/**
 * A Project over several repositories: its root holds them and is none itself, so gh and git never run there
 * (ADR-0045; the same rule as the Stages' reader). A layout the Harness did not say repositories for (none) is read
 * as one repository, as before.
 */
export const severalRepos = (layout: Pick<ProjectLayout, 'repos'>): boolean => layout.repos.length > 1

let shared: Promise<TicketPathReader> | undefined

/**
 * The app's reader, made on first use: the Projects of the store, gh through the app's one PR tracker (GH_TOKEN of the
 * Profile's account), the Tickets of the workflow model the app watches, the Tickets root of each Project's layout.
 * Imported lazily, so loading this module starts none of them.
 */
export function sharedTicketPathReader(): Promise<TicketPathReader> {
  shared ??= (async () => {
    const [{ app }, { TicketPathReader }, { appProfile }, { sharedPrTracker }, { workflowHub }, { projectStore }, { harnessHomes }, { claudeHome }, { appGithubHealth }, { projectLayouts }, { ticketsAtRoot }] = await Promise.all([
      import('electron'),
      import('../flight-recorder/ticket-path-reader'),
      import('./runs'),
      import('./checks'),
      import('./workflow'),
      import('../projects/store'),
      import('../harness/locate'),
      import('../storage/paths'),
      import('../github/github-health'),
      import('../workflow/folder'),
      import('../github/in-project'),
    ])
    const reader = new TicketPathReader({
      harnessHome: harnessHomes(claudeHome()).harnessHome,
      projectRoot: (projectId) => projectStore().get(projectId).path,
      ticketsRoot: async (root) => (await projectLayouts().get(root)).ticketsRoot,
      // gh runs in no folder that holds several repositories (ADR-0045), as for the checks.
      severalRepos: async (root) => severalRepos(await projectLayouts().get(root)),
      profile: appProfile,
      gh: (root, args) => sharedPrTracker().gh(root, args),
      githubHealth: appGithubHealth('Ticket path'),
      // The model of a Project the app watches; none is started for this.
      tickets: async (root) => ticketsAtRoot((await workflowHub.model(root))?.tickets ?? [], await projectLayouts().get(root)),
    })
    // The poll's timer goes with the app.
    app.on('will-quit', () => reader.dispose())
    return reader
  })()
  // A failed start is not kept: the next call tries again.
  shared.catch(() => {
    shared = undefined
  })
  return shared
}

export default ticketPathHandlers(sharedTicketPathReader) satisfies HandlerModule
