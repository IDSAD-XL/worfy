// Handlers of the `results` domain (src/shared/ipc/results.ts, worfy-results ticket 03): the list of a Project's Results
// from the app's one hub (src/main/results/hub.ts) over the app's sources (src/main/results/sources.ts) — its Card store,
// its Canvas, its workflow hub and git. A window subscribes to a Project's list with `results.get` and stays subscribed
// until `results.close` or until it is gone; a Linked machine's client the same way, and it gets the same list, its
// pictures too (ADR-0120, Amendment of 2026-12-06; worfy-results ticket 13): their files, and a prototype's page, it
// asks for with `results.file`, by the Result's id (src/main/results/result-files.ts). One thing differs there: the title of
// a story made by the button goes through Masking, as the story itself does (stories/linked.ts, worfy-polish ticket 586). The pictures of the Cards and of
// the prototypes (tickets 07 and 08, src/main/results/card-pictures.ts) are taken for a window of this Machine only,
// while it is on screen: `results.picture.start` and `results.picture.wait`.
import { BrowserWindow, nativeTheme, session, type WebContents } from 'electron'
import { CARD_KIND } from '../../shared/canvas/tools'
import { failedSnapshot, workflowSnapshot } from '../../shared/cards/bridge'
import { cardPicturesStore, evidenceImagesStore } from '../../shared/images'
import {
  resultsChanged,
  resultsClose,
  resultsFile,
  resultsGet,
  resultsPictureStart,
  resultsPictureWait,
  resultsPrototypeClose,
  resultsPrototypeEscape,
  resultsPrototypeOpen,
} from '../../shared/ipc/results'
import type { Result } from '../../shared/results/result'
import { SNAPSHOT_PARTITION, VIEWER_PARTITION } from '../browser/attach-policy'
import { cardDataStore, onCardDataSet } from '../cards/data'
import { CardStore, cardStore } from '../cards/store'
import { ClientHolders, clientOf } from '../clients'
import { appOffMainOnlyResizer } from '../images/protocol'
import { appImageStore } from '../images/stores'
import { layoutStore } from '../layout/store'
import { isRemoteCall } from '../link/caller'
import { appLinkFiles } from '../link/file-chunks'
import { appMaskingStore } from '../masking/store'
import { prototypeTopicFolder } from '../product/topic'
import { projectMaskingSettings } from '../projects/settings'
import { projectStore } from '../projects/store'
import { CardPictures, installCardPictures } from '../results/card-pictures'
import { ResultsHub } from '../results/hub'
import { fetchLinkedMaterialPrototype, fetchLinkedPrototype, linkedPrototypesDir } from '../results/linked-prototypes'
import { installPrototypeViewers, PrototypeViewers } from '../results/prototype-viewer'
import { readResultFileChunk, type ResultFileRequest } from '../results/result-files'
import { newestChange, ResultSources, type ResultsParts } from '../results/sources'
import { dataRoot } from '../storage/paths'
import { linkedTitles } from '../stories/linked'
import { projectLayouts } from '../workflow/folder'
import { workflowHub } from './workflow'
import { defineHandler, emit, type HandlerModule } from './index'

/** Whether the window of `sender` is on screen: shown and not minimized. */
function windowShown(sender: WebContents): boolean {
  const window = BrowserWindow.fromWebContents(sender)
  return window !== null && !window.isDestroyed() && window.isVisible() && !window.isMinimized()
}

/** `results` of a Project as a Linked machine gets them: the title of each story made by the button as its view there shows it. */
function appResultsForLinked(projectId: string, results: Result[]): Result[] {
  const keys = results.flatMap(({ open }) => (open.kind === 'saved-story' ? [open.key] : []))
  if (keys.length === 0) return results
  const project = projectStore().get(projectId)
  const dataDir = projectStore().dataDir(project.id)
  const titles = linkedTitles(project.path, () => projectMaskingSettings(dataDir, project.id, appMaskingStore()), dataDir, keys)
  return results.map((result) => (result.open.kind === 'saved-story' ? { ...result, title: titles.get(result.open.key)?.trim() || result.open.key } : result))
}

/**
 * The handlers over a hub and the Card pictures; tests pass their own. The pictures are asked only by a window of this
 * Machine (the channels are `local`), and only while it is on screen (`shown`). So is the prototype viewer (ticket 12):
 * a window opens and closes the viewers it holds, a Linked machine's prototype too (ticket 13). `files` reads a file
 * of a Result for a Linked machine's window (`results.file`, ticket 13); `forLinked` is the list as that window gets it.
 */
export function resultsHandlers(
  hub: () => Pick<ResultsHub, 'subscribe' | 'unsubscribe' | 'drop'>,
  pictures: () => Pick<CardPictures, 'start' | 'wait'> = appCardPictures,
  shown: (sender: WebContents) => boolean = windowShown,
  viewers: () => Pick<PrototypeViewers, 'show' | 'close'> = appPrototypeViewers,
  files: (request: ResultFileRequest) => ReturnType<typeof readResultFileChunk> = appResultFile,
  forLinked: (projectId: string, results: Result[]) => Result[] = appResultsForLinked,
): HandlerModule {
  /** The client holding each id leaves every list when it is destroyed or another client takes its id. */
  const holders = new ClientHolders((id) => hub().drop(id))
  return [
    defineHandler(resultsGet, async ({ projectId }, { event }) => {
      const client = clientOf(event)
      if (client === undefined) throw new Error('results.get: the call came from no client')
      if (!holders.hold(client)) throw new Error('results.get: the client is gone')
      const shownTo = (results: Result[]): Result[] => (isRemoteCall(event) ? forLinked(projectId, results) : results)
      const results = await hub().subscribe(projectId, client.id, (next) => {
        if (!client.isDestroyed()) emit(client, resultsChanged, { projectId, results: shownTo(next) })
      })
      return { projectId, results: shownTo(results) }
    }),
    defineHandler(resultsFile, (request) => files(request)),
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
      linked: {
        fetch: (machine, request) => fetchLinkedPrototype(appLinkFiles, machine, request),
        fetchMaterial: (machine, request) => fetchLinkedMaterialPrototype(appLinkFiles, machine, request),
        cacheDir: () => linkedPrototypesDir(dataRoot()),
      },
      // A prototype of an Epic's materials (worfy-epic-overview ticket 08), read by the `epic` channels' module when
      // first asked: it is loaded with them, not with this one.
      material: async (projectId, _epic, path) => (await import('./epic')).appMaterialPrototype(projectId, path),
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

/** What the list of Results is read from in the app, its Cards from `cards`; without their pictures. */
const appResultsParts = (cards: CardStore): ResultsParts => ({
  project: (id) => {
    const project = projectStore().get(id)
    return { id: project.id, root: project.path, dataDir: projectStore().dataDir(project.id) }
  },
  layout: (root) => projectLayouts().get(root),
  cards,
  nodes: (projectId) => layoutStore().get(projectId).layout.nodes,
  workflow: workflowHub,
})

let shared: ResultsHub | undefined

/** The app's one hub, made at the first call. */
export function appResults(): ResultsHub {
  shared ??= new ResultsHub(new ResultSources({ ...appResultsParts(cardStore()), pictures: appCardPictures(), onCardDataSet }))
  return shared
}

let unfollowed: ResultSources | undefined

/**
 * The Results of a Project now, the newest first, as a Linked machine gets them, for the phone's list of all Projects
 * (worfy-mobile ticket 17, src/main/home/sources.ts). Nothing is followed for it: the Card store of the app watches the
 * Cards of each Project it reads one of, so this has one that does not. And no picture is taken or deleted: they are of
 * the lists a window shows.
 */
export async function appResultsNow(projectId: string): Promise<Result[]> {
  unfollowed ??= new ResultSources(
    appResultsParts(new CardStore({ dataDirOf: (id) => projectStore().dataDir(projectStore().get(id).id), projectIds: () => projectStore().list().map(({ id }) => id), watch: false })),
  )
  return appResultsForLinked(projectId, await unfollowed.read(projectId))
}

/** A file of a Result of a Project of this Machine, for a Linked machine's window (`results.file`, result-files.ts). */
export function appResultFile(request: ResultFileRequest): ReturnType<typeof readResultFileChunk> {
  return readResultFileChunk(
    {
      hasProject: (projectId) => projectStore().list().some((project) => project.id === projectId),
      result: (projectId, resultId) => appResults().find(projectId, resultId),
      cardPictures: async (projectId) => {
        const store = cardPicturesStore(projectId)
        return store === null ? null : appImageStore(store)
      },
      evidence: async (projectId) => {
        const store = evidenceImagesStore(projectId)
        return store === null ? null : appImageStore(store)
      },
      prototypeTopic: async (projectId, topic) => prototypeTopicFolder(await projectLayouts().get(projectStore().get(projectId).path), topic),
      resize: appOffMainOnlyResizer,
    },
    request,
  )
}

export default resultsHandlers(appResults) satisfies HandlerModule
