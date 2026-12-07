// Handlers of the `results` domain (src/shared/ipc/results.ts, worfy-results ticket 03): the list of a Project's Results
// from the app's one hub (src/main/results/hub.ts) over the app's sources (src/main/results/sources.ts) — its Card store,
// its Canvas, its workflow hub and git. A window subscribes to a Project's list with `results.get` and stays subscribed
// until `results.close` or until it is gone; a Linked machine's client the same way. A call through a Link gets the
// list with a placeholder for every picture, in the answer and in every event after it (ADR-0120, point 6); the
// pictures stay on their own Machine. The pictures of the Cards and of the prototypes (tickets 07 and 08,
// src/main/results/card-pictures.ts) are taken for a window of this Machine only, while it is on screen:
// `results.picture.start` and `results.picture.wait`.
import { BrowserWindow, nativeTheme, session, type WebContents } from 'electron'
import { CARD_KIND } from '../../shared/canvas/tools'
import { failedSnapshot, workflowSnapshot } from '../../shared/cards/bridge'
import { resultsChanged, resultsClose, resultsGet, resultsPictureStart, resultsPictureWait, resultsPrototypeClose, resultsPrototypeEscape, resultsPrototypeOpen } from '../../shared/ipc/results'
import type { Result } from '../../shared/results/result'
import { withoutImages } from '../../shared/results/rules'
import { SNAPSHOT_PARTITION, VIEWER_PARTITION } from '../browser/attach-policy'
import { cardDataStore, onCardDataSet } from '../cards/data'
import { cardStore } from '../cards/store'
import { ClientHolders, clientOf } from '../clients'
import { layoutStore } from '../layout/store'
import { isRemoteCall } from '../link/caller'
import { prototypeTopicFolder } from '../product/topic'
import { projectStore } from '../projects/store'
import { CardPictures, installCardPictures } from '../results/card-pictures'
import { ResultsHub } from '../results/hub'
import { installPrototypeViewers, PrototypeViewers } from '../results/prototype-viewer'
import { newestChange, ResultSources } from '../results/sources'
import { projectLayouts } from '../workflow/folder'
import { workflowHub } from './workflow'
import { defineHandler, emit, type HandlerModule } from './index'

/** Whether the window of `sender` is on screen: shown and not minimized. */
function windowShown(sender: WebContents): boolean {
  const window = BrowserWindow.fromWebContents(sender)
  return window !== null && !window.isDestroyed() && window.isVisible() && !window.isMinimized()
}

/**
 * The handlers over a hub and the Card pictures; tests pass their own. The pictures are asked only by a window of this
 * Machine (the channels are `local`), and only while it is on screen (`shown`). So is the prototype viewer (ticket 12):
 * a window opens and closes the one viewer it holds.
 */
export function resultsHandlers(
  hub: () => Pick<ResultsHub, 'subscribe' | 'unsubscribe' | 'drop'>,
  pictures: () => Pick<CardPictures, 'start' | 'wait'> = appCardPictures,
  shown: (sender: WebContents) => boolean = windowShown,
  viewers: () => Pick<PrototypeViewers, 'show' | 'close'> = appPrototypeViewers,
): HandlerModule {
  /** The client holding each id leaves every list when it is destroyed or another client takes its id. */
  const holders = new ClientHolders((id) => hub().drop(id))
  return [
    defineHandler(resultsGet, async ({ projectId }, { event }) => {
      const client = clientOf(event)
      if (client === undefined) throw new Error('results.get: the call came from no client')
      if (!holders.hold(client)) throw new Error('results.get: the client is gone')
      const shown = isRemoteCall(event) ? withoutImages : (results: Result[]) => results
      const results = await hub().subscribe(projectId, client.id, (next) => {
        if (!client.isDestroyed()) emit(client, resultsChanged, { projectId, results: shown(next) })
      })
      return { projectId, results: shown(results) }
    }),
    defineHandler(resultsClose, ({ projectId }, { event }) => {
      const client = clientOf(event)
      return { closed: client === undefined ? false : hub().unsubscribe(projectId, client.id) }
    }),
    defineHandler(resultsPictureStart, (request, { event }) => pictures().start(request, shown(event.sender))),
    defineHandler(resultsPictureWait, async ({ token }) => ({ taken: await pictures().wait(token) })),
    defineHandler(resultsPrototypeOpen, (request, { event }) => viewers().show(event.sender, request)),
    defineHandler(resultsPrototypeClose, ({ token }, { event }) => ({ closed: viewers().close(event.sender, token) })),
  ]
}

let viewers: PrototypeViewers | undefined

/** The app's prototype viewers, made at the first call (prototype-viewer.ts). */
export function appPrototypeViewers(): PrototypeViewers {
  if (viewers === undefined) {
    viewers = new PrototypeViewers({
      session: () => session.fromPartition(VIEWER_PARTITION),
      topicFolder: async (projectId, topic) => prototypeTopicFolder(await projectLayouts().get(projectStore().get(projectId).path), topic),
      theme: () => (nativeTheme.shouldUseDarkColors ? 'dark' : 'light'),
      onThemeChange: (listener) => nativeTheme.on('updated', listener),
      escape: (host, token) => emit(host, resultsPrototypeEscape, { token }),
    })
    installPrototypeViewers(viewers)
  }
  return viewers
}

let pictures: CardPictures | undefined

/** The app's pictures of the Cards, made at the first call (card-pictures.ts). */
export function appCardPictures(): CardPictures {
  if (pictures === undefined) {
    pictures = new CardPictures({
      folders: (projectId) => ({ dataDir: projectStore().dataDir(projectStore().get(projectId).id), cardsDir: cardStore().cardsDir(projectId) }),
      nodeSize: (projectId, cardId) => {
        const node = layoutStore()
          .get(projectId)
          .layout.nodes.find((each) => each.kind === CARD_KIND && each.id === cardId)
        return node === undefined ? null : { width: node.w, height: node.h }
      },
      cardData: (projectId, cardId) => cardDataStore().get(projectId, cardId),
      workflow: async (projectId) => {
        const model = await workflowHub.model(projectStore().get(projectId).path)
        return model === null ? failedSnapshot('the workflow is not read yet') : workflowSnapshot(model, undefined)
      },
      changedAt: (projectId, cardId) => newestChange(cardStore().cardDir(projectId, cardId)),
      theme: () => (nativeTheme.shouldUseDarkColors ? 'dark' : 'light'),
      session: () => session.fromPartition(SNAPSHOT_PARTITION),
      prototypeTopic: async (projectId, topic) => prototypeTopicFolder(await projectLayouts().get(projectStore().get(projectId).path), topic),
    })
    installCardPictures(pictures)
  }
  return pictures
}

let shared: ResultsHub | undefined

/** The app's one hub, made at the first call. */
export function appResults(): ResultsHub {
  shared ??= new ResultsHub(
    new ResultSources({
      project: (id) => {
        const project = projectStore().get(id)
        return { id: project.id, root: project.path, dataDir: projectStore().dataDir(project.id) }
      },
      layout: (root) => projectLayouts().get(root),
      cards: cardStore(),
      nodes: (projectId) => layoutStore().get(projectId).layout.nodes,
      workflow: workflowHub,
      pictures: appCardPictures(),
      onCardDataSet,
    }),
  )
  return shared
}

export default resultsHandlers(appResults) satisfies HandlerModule
