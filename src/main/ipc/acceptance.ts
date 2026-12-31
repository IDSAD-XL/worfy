// Handlers of the `acceptance` domain (src/shared/ipc/acceptance.ts, worfy-acceptance ticket 01): the checks that wait
// for the owner in every Project of this Machine, from the app's one service (src/main/acceptance/service.ts) over the
// workflow hub. A window subscribes with its first `acceptance.get` and stays subscribed until it is gone; a Linked
// machine's client the same way, as `projectPulse.get` (src/main/ipc/project-pulse.ts).
//
// The Stable copy line (worfy-acceptance ticket 02) asks gh through the app's PR tracker, as the Project's GitHub
// account, and reads the Available update of the app's Update service; both modules are loaded when first needed.
//
// A Linked machine sees no Project kept on this Machine only (`localOnly`), as in `projects.list`: neither in the answer
// nor in any event after it. The link's own event filter looks at the top of a payload only, so the filter is here.
//
// "Accept by use" (worfy-guided-acceptance ticket 08): the cards are of this Machine's Stable copy, so a Linked machine
// gets none, and its two channels are `local`. A click sends its checks through the app's launcher, all in one message.
//
// The Sitting (worfy-guided-acceptance ticket 03, src/main/acceptance/sitting.ts) is this Machine's own too: every channel of it
// is `local`, and the answer for a Linked machine has no `recipe`, so its window shows neither the strip nor the groups.
import { homedir } from 'node:os'
import { app } from 'electron'
import {
  acceptanceAskToFix,
  acceptanceAskToPrepare,
  acceptanceByUseAccept,
  acceptanceByUseNotYet,
  acceptanceChanged,
  acceptanceGet,
  sittingAnswer,
  sittingChanged,
  sittingGet,
  sittingSend,
  sittingStart,
  sittingTakeBack,
  type AcceptanceRow,
  type AcceptanceState,
} from '../../shared/ipc/acceptance'
import { checkCopyChanged } from '../../shared/ipc/check-copy'
import type { UpdateSnapshot } from '../../shared/ipc/update'
import { acceptByUse } from '../acceptance/by-use'
import { CheckCopy, lastLines } from '../acceptance/check-copy'
import { CheckCopyDriver } from '../acceptance/check-copy-driver'
import { AcceptancePictures } from '../acceptance/pictures'
import { readData } from '../acceptance/recipe-data'
import { AcceptanceService } from '../acceptance/service'
import { SittingService, type NamedInMessage } from '../acceptance/sitting'
import { readStableBuilds, useRecorder } from '../acceptance/stable-builds'
import { stableCopyCommit, type StableLineSources } from '../acceptance/stable-line'
import type { ActionLauncher } from '../actions/launch'
import type { Autopilot } from '../autopilot/run'
import { onAutopilotState } from '../autopilot/state-listeners'
import { toEveryWindow } from '../broadcast'
import { isCheckCopy } from '../check-copy-mode'
import { runsFromStableCopy } from '../update/stable-copy'
import { isRemoteCall } from '../link/caller'
import { linkPlatform } from '../link/messages'
import { ClientHolders, clientOf } from '../clients'
import { projectStore } from '../projects/store'
import { dataRoot } from '../storage/paths'
import { projectLayouts } from '../workflow/folder'
import { workflowHub } from './workflow'
import { defineHandler, emit, type HandlerModule } from './index'

/** The ids of the Projects kept on this Machine only. */
function appLocalOnly(): ReadonlySet<string> {
  return new Set(projectStore().list().filter((project) => project.localOnly === true).map((project) => project.id))
}

/** What a Linked machine gets: no card of "Accept by use", no Check recipe, and no row of the Projects of `hidden`. */
function forLinked(state: AcceptanceState, hidden: ReadonlySet<string>): AcceptanceState {
  const shown = { ...without(state, hidden) }
  delete shown.byUse
  const plain = (row: AcceptanceRow): AcceptanceRow => {
    const copy = { ...row }
    if (copy.kind === 'item') delete copy.recipe
    return copy
  }
  return { ...shown, groups: shown.groups.map(({ group, rows }) => ({ group, rows: rows.map(plain) })) }
}

/** The queue without the rows of the Projects of `hidden`, and without their names among those not read. */
function without(state: AcceptanceState, hidden: ReadonlySet<string>): AcceptanceState {
  if (hidden.size === 0) return state
  const { unread = [], ...rest } = state
  const named = unread.filter((project) => !hidden.has(project.projectId))
  return {
    ...rest,
    groups: state.groups.map(({ group, rows }) => ({ group, rows: rows.filter((row) => !hidden.has(row.ticket.projectId)) })),
    ...(named.length === 0 ? {} : { unread: named }),
  }
}

/** The handlers over a service; tests pass their own service and list of local-only Projects. */
export function acceptanceHandlers(
  service: () => Pick<AcceptanceService, 'subscribe' | 'unsubscribe' | 'byUseOffer' | 'byUseNotYet'>,
  localOnly: () => ReadonlySet<string> = appLocalOnly,
  launcher: () => Promise<Pick<ActionLauncher, 'ownerCheck' | 'ownerCheckList'>> = appLauncher,
  sitting: () => Pick<SittingService, 'get' | 'start' | 'answer' | 'send' | 'takeBack' | 'askToFix' | 'askToPrepare'> = appSitting,
  answeredHere: (check: string) => Promise<void> = async (check) => sharedCheckCopy?.answered(check),
): HandlerModule {
  /** The client holding each id leaves the service when it is destroyed or another client takes its id. */
  const holders = new ClientHolders((id) => void service().unsubscribe(id))
  return [
    defineHandler(acceptanceGet, async (_input, { event }) => {
      const client = clientOf(event)
      if (client === undefined) throw new Error('acceptance.get: the call came from no client')
      if (!holders.hold(client)) throw new Error('acceptance.get: the client is gone')
      // Read at every answer and event: a Project may be made local-only while the client is subscribed.
      const shown = isRemoteCall(event) ? (state: AcceptanceState) => forLinked(state, localOnly()) : (state: AcceptanceState) => state
      const state = await service().subscribe(client.id, (next) => {
        if (!client.isDestroyed()) emit(client, acceptanceChanged, shown(next))
      })
      return shown(state)
    }),
    defineHandler(acceptanceByUseAccept, async (request) => acceptByUse(service(), await launcher(), request)),
    defineHandler(acceptanceByUseNotYet, ({ projectId, epic }) => service().byUseNotYet(projectId, epic)),
    defineHandler(sittingGet, () => sitting().get()),
    defineHandler(sittingStart, () => sitting().start()),
    defineHandler(sittingAnswer, async (answer) => {
      const state = await sitting().answer(answer)
      // The second window goes on from the check answered here; nothing of the answer waits for it.
      void answeredHere(answer.id)
      return state
    }),
    defineHandler(sittingSend, ({ version }) => sitting().send(version)),
    defineHandler(sittingTakeBack, ({ id }) => sitting().takeBack(id)),
    defineHandler(acceptanceAskToFix, (key) => sitting().askToFix(key)),
    defineHandler(acceptanceAskToPrepare, (request) => sitting().askToPrepare(request)),
  ]
}

/** The app's launcher, loaded at the click: it takes this module's service the same way (./actions.ts). */
const appLauncher = async (): Promise<ActionLauncher> => (await import('./actions')).sharedLauncher()

let shared: AcceptanceService | undefined

let sharedPictures: AcceptancePictures | undefined
/** The app's one keeper of the pictures of the checks: the Sitting puts them there, the Acceptance service clears them away. */
const appPictures = (): AcceptancePictures => (sharedPictures ??= new AcceptancePictures((projectId) => projectStore().dataDir(projectId)))

/** The app's Update module once loaded: its snapshot holds the Available update and the commit of this run. */
let update: typeof import('./update') | undefined

/** What the Stable copy line reads in the app, each part replaceable in tests. */
export interface StableSourceParts {
  gh: StableLineSources['gh']
  /** This run is the packaged Stable copy (runsFromStableCopy). */
  thisRunIsStable: () => boolean
  /** The Update snapshot of this run; null while its module is not loaded. */
  snapshot: () => Pick<UpdateSnapshot, 'enabled' | 'available'> | null
  /** This run's own commit (appRunning); undefined while not known yet, null when it names none. Read once. */
  ownCommit: () => string | null | undefined
  /** The commit the file next to the Stable copy names (stableCopyCommit). */
  fileCommit: () => string | null
}

/**
 * The sources of the Stable copy line (spec, "Stable copy of an item"): when this run is the Stable copy, its own commit,
 * read once — not the `running` of the update state, which an update check writes only once it ends, so right after a
 * restart into an Update it still names the copy before; else, and until this run's commit is known, the file next to
 * the copy. Whether this copy checks for updates and its Available update come from the Update snapshot.
 */
export function stableSources(parts: StableSourceParts): StableLineSources {
  let own: string | null | undefined
  const ownCommit = (): string | null => {
    if (own === undefined) own = parts.ownCommit()
    return own ?? null
  }
  return {
    gh: parts.gh,
    stableCommit: () => (parts.thisRunIsStable() ? ownCommit() : null) ?? parts.fileCommit(),
    update: () => {
      const snapshot = parts.snapshot()
      return { checks: snapshot?.enabled ?? false, available: snapshot?.available ?? null }
    },
  }
}

/** The app's sources: gh as the Project's account (the PR tracker's) and the app's Update service, loaded when first needed. */
function appStableSources(): StableLineSources {
  void import('./update').then(
    (module) => (update = module),
    (error: unknown) => console.warn('[acceptance] the Update service did not load: no Available update for Update first', error),
  )
  return stableSources({
    gh: async (root, args) => (await import('./checks')).sharedPrTracker().gh(root, args),
    thisRunIsStable: () => runsFromStableCopy({ packaged: app.isPackaged, execPath: process.execPath, env: process.env }),
    snapshot: () => update?.appUpdate().snapshot() ?? null,
    ownCommit: () => (update === undefined ? undefined : update.appRunning().commit || null),
    fileCommit: () => stableCopyCommit(),
  })
}

/** The app's one service over the workflow hub and the Project list, made at the first call. */
export function appAcceptance(): AcceptanceService {
  shared ??= new AcceptanceService({
    hub: workflowHub,
    projects: () => projectStore().list(),
    dataDir: (projectId) => projectStore().dataDir(projectId),
    onProjectsChange: (listener) => projectStore().onChange(() => listener()),
    stable: appStableSources(),
    byUse: { builds: () => readStableBuilds(dataRoot()), layout: (root) => projectLayouts().get(root) },
    recipes: { layout: (root) => projectLayouts().get(root) },
    pictures: appPictures(),
  })
  return shared
}

/** The app's Autopilot, once the start of the app has taken up the Runs a restart cut off (sittingMaySend). */
let autopilot: Pick<Autopilot, 'running' | 'state'> | undefined
let sharedSitting: SittingService | undefined

/** The app's one Sitting, over its Acceptance service; every window of this Machine hears each change. */
export function appSitting(): SittingService {
  sharedSitting ??= new SittingService(
    {
      acceptance: appAcceptance(),
      projects: () => projectStore().list(),
      onProjectsChange: (listener) => projectStore().onChange(() => listener()),
      dataDir: (projectId) => projectStore().dataDir(projectId),
      pictures: appPictures(),
      launcher: appLauncher,
      autopilotRuns: (projectId) => autopilot === undefined || autopilot.running(projectId) || autopilot.state(projectId).cutOff?.goesOn === true,
      orchestrator: openOrchestrator,
      platform: linkPlatform(),
      runs: () => (runsFromStableCopy({ packaged: app.isPackaged, execPath: process.execPath, env: process.env }) ? 'stable' : app.isPackaged ? 'installed' : 'dev'),
    },
    (state) => {
      toEveryWindow((client) => emit(client, sittingChanged, state))
      sharedCheckCopy?.follow(state)
    },
  )
  return sharedSitting
}

let sharedCheckCopy: CheckCopyDriver | undefined
/** The commit of this worfy, read once; '' when it names none, and until the Update module has loaded. */
let build: string | undefined

/** The app's one Check copy at a time (worfy-guided-acceptance ticket 06), over its Sitting; every window of this Machine hears of it. */
export function appCheckCopy(): CheckCopyDriver {
  if (sharedCheckCopy === undefined) {
    // A copy opens no copy: it has no Sitting of the person.
    if (isCheckCopy()) throw new Error('This is a check copy already')
    const driver = new CheckCopyDriver(
      {
        acceptance: appAcceptance(),
        sitting: appSitting(),
        rootOf: (projectId) => projectStore().list().find(({ id }) => id === projectId)?.path,
        dataDir: (projectId) => projectStore().dataDir(projectId),
        readData: (root, epic, recipe, commit) => readData({ layout: (of) => projectLayouts().get(of) }, root, epic, recipe, commit),
        start: (input, first) => CheckCopy.start(input, first),
        build: () => (update === undefined ? '' : (build ??= update.appRunning().commit)),
        plain: (reason) => lastLines(reason, [homedir()]),
      },
      (state) => toEveryWindow((client) => emit(client, checkCopyChanged, state)),
    )
    app.on('will-quit', () => driver.quit())
    sharedCheckCopy = driver
  }
  return sharedCheckCopy
}

/**
 * Called once at the start of the app (src/main/index.ts), after the Runs a restart cut off have gone on or wait for a person: the
 * answers held for a Run go when none is left in their Project, now and at each Run that ends.
 */
export async function sittingMaySend(of: Pick<Autopilot, 'running' | 'state'>): Promise<void> {
  autopilot = of
  onAutopilotState(({ status }) => {
    if (status === 'stopped') void appSitting().flush()
  })
  await appSitting().release()
}

/** Opens the Project's Orchestrator; what it answers sends one message, which starts its Session when it has none. */
async function openOrchestrator(projectId: string, { epics, hashes = [] }: NamedInMessage): Promise<(text: string) => void> {
  const [{ sharedOrchestrators }, { sharedRegistry }, { workflowIdentifiers }] = await Promise.all([import('../agent/app-orchestrators'), import('../agent/app-registry'), import('../agent/session/masking')])
  const { sessionId } = await sharedOrchestrators().open(projectId)
  if (sessionId === null) throw new Error('The Orchestrator has no Session')
  const session = sharedRegistry().get(sessionId)
  return (text) => {
    // The Epics' names and the Project's path go to the agent unmasked, as in every message of the launcher (worfy-prompt-privacy 03).
    const { path } = projectStore().get(projectId)
    session.keepUnmasked?.([...epics.flatMap((epic) => workflowIdentifiers(epic, path, [])), ...hashes])
    session.send(text)
  }
}

/**
 * What the app calls when a person is at worfy (followUse): the day is kept for the build that runs (stable-builds.ts). Null in any
 * run that is not the packaged Stable copy.
 */
export function appStableUse(): (() => Promise<void>) | null {
  return useRecorder({
    stable: () => runsFromStableCopy({ packaged: app.isPackaged, execPath: process.execPath, env: process.env }),
    commit: async () => (await import('./update')).appRunning().commit || null,
    dataDir: () => dataRoot(),
    now: Date.now,
  })
}

export default acceptanceHandlers(appAcceptance) satisfies HandlerModule
