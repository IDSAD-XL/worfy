import { appendFileSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, shell } from 'electron'
import {
  CANVAS_NOT_SAVED,
  projectsAdd,
  projectsBrowse,
  projectsChanged,
  projectsConnectAccounts,
  projectsConnectActivity,
  projectsConnectCheck,
  projectsConnectDraft,
  projectsConnectInspect,
  projectsConnectSignIn,
  projectsConnectSignInClose,
  projectsConnectSignInExit,
  projectsConnectSignInInput,
  projectsConnectSignInOutput,
  projectsConnectSignInResize,
  projectsConnectStop,
  projectsConnectWrite,
  projectsHold,
  projectsList,
  projectsPause,
  projectsMaskingWordsGet,
  projectsMaskingWordsSet,
  projectsPickFolder,
  projectsRemovalPreview,
  projectsRemovalReveal,
  projectsRemove,
  projectsRemoveProject,
  projectsReviewerBuild,
  projectsReviewerBuilding,
  projectsReviewerDelete,
  projectsReviewerGet,
  projectsReviewerLater,
  projectsReviewerRemind,
  projectsReviewerOffer,
  projectsSelect,
  projectsSettingsChanged,
  projectsSettingsDefaults,
  projectsSettingsGet,
  projectsSettingsSet,
  type ProjectsState,
} from '../../shared/ipc/projects'
import type { InvokeOutput } from '../../shared/ipc/channels'
import { OwnWordsLost } from '../../shared/masking/unreadable'
import { defaultProjectSettings } from '../../shared/projects/action-templates'
import type { VendorId } from '../../shared/vendors/vendor'
import { agentEnv } from '../agent/env'
import { fakeQueryFactory } from '../agent/fake-query'
import { toEveryWindow } from '../broadcast'
import { liveBrowsers } from '../browser/live'
import { clientOf, type Client } from '../clients'
import { FollowedCalls } from '../followed-calls'
import { signInBlock, signInRegistry, type GhProgram } from '../github/accounts'
import { appGithubHealth } from '../github/github-health'
import { readGateConfig } from '../gate/state'
import { gateRegistryRepos } from '../getting-started/demo'
import { accountAuth, ghRunner } from '../github/prs'
import { bundledHarnessDir } from '../harness/bundled'
import { currentHarness, harnessHomes, locateHarness, profileRegistryFiles, scriptEnv } from '../harness/locate'
import { harnessScriptEnv } from '../harness/script-env'
import { saveFailure } from '../layout/save-retry'
import { layoutStore } from '../layout/store'
import { isRemoteCall, localProjectRefusal, setLocalProjects } from '../link/caller'
import { browseFolder } from '../projects/browse'
import { connectScriptRunner, ProjectConnector, type ConnectScript } from '../projects/connect'
import { projectHolds } from '../projects/holds'
import { openUnlessUnsaved } from '../projects/open'
import { ProjectRemover, removalPreview, type ProjectRemovalDeps } from '../projects/remove'
import { deleteTeamReviewer, offerTeamReviewer, privateFolder, probeRunner, readProfileDir, readTeamReviewer, remindTeamReviewer } from '../projects/review-offer'
import { readProjectSettings, savedByHand, writeHumanReviewOffer, writeHumanReviewReminder, writeProjectSettings, wordsRefusal, writeProjectWords, type ProjectWordStore } from '../projects/settings'
import { projectStore, runGitAsChecked } from '../projects/store'
import { claudeHome, dataRoot, harnessHome } from '../storage/paths'
import type { TerminalRegistry } from '../terminal/pty'
import { assistDir } from '../terminal-ai/options'
import { claudeOneShotOver } from '../vendors/claude/one-shot'
import type { OneShot } from '../vendors/one-shot'
import { vendorDriver } from '../vendors/registry'
import { accountForGh, profileRunner, readGithubAccount } from '../workflow/profile'
import { appInstaller } from './harness'
import { appProjectAccounts } from './project-accounts'
import { defineHandler, emit, type EventTarget, type HandlerModule } from './index'

const store = projectStore()

// ── the own word list of Masking (worfy-prompt-privacy ticket 05) ──────────────────────────────

let wordStore: ProjectWordStore | undefined

/**
 * Wires the store of the Projects' own word lists: the Masking store of worfy-prompt-privacy ticket 04
 * (src/main/masking/store.ts). Until a start wires one, projects.masking.words.* refuse, and nothing is written
 * anywhere else: the list is never kept in settings.json.
 */
export function useProjectWordStore(words: ProjectWordStore): void {
  wordStore = words
}

function projectWords(): ProjectWordStore {
  if (wordStore === undefined) throw new Error('the own word list is not available: the Masking store is not wired in this build')
  return wordStore
}

// ── connecting a Project (worfy-harness ticket 24, src/main/projects/connect.ts) ──────────────

let quitting: AbortController | undefined

/**
 * Aborted when the app quits: the Harness scripts of this module still running then are killed.
 * Subscribed on the first run of a script, so loading the module touches no app event.
 */
function quitSignal(): AbortSignal {
  if (quitting === undefined) {
    const controller = new AbortController()
    app.on('will-quit', () => controller.abort())
    quitting = controller
  }
  return quitting.signal
}

/**
 * `bin/project-connect` of the Harness on the machine, with the login shell's PATH (node) and
 * HARNESS_HOME, started as `node <script>` by the shared launcher (worfy-windows ticket 30). The
 * write may run for up to 30 minutes and has no Stop of its own: a script still running when the
 * app quits is killed (will-quit, as the other children of this module are ended).
 */
function appConnectScript(): ConnectScript {
  return connectScriptRunner({
    harness: () => locateHarness(harnessHomes(claudeHome())),
    env: async () => (await agentEnv()).env,
    signal: quitSignal,
  })
}

/** The gate registry files the machine's bin/profile reads, with the environment it runs with. */
const gateRegistries = async (): Promise<string[]> => profileRegistryFiles(scriptEnv(locateHarness(harnessHomes(claudeHome())), (await agentEnv()).env))

/**
 * The Vendor whose agent writes the draft of a Project's profile: Claude Code, which the first release
 * needs for the draft (spec decision 6 of worfy-multi-vendor; a draft on Codex comes with a Codex-only
 * user, outside that Epic).
 */
export const DRAFT_VENDOR: VendorId = 'claude'

/**
 * The single request of the draft: the oneShot part of DRAFT_VENDOR's driver. Under WORFY_AGENT=fake the
 * Claude driver's oneShot over the fake agent, which plays test/fixtures/agent-scripts/<WORFY_DRAFT_SCRIPT
 * or "profile-draft">.jsonl and appends what it was asked to WORFY_AGENT_LOG, as the Sessions' query does
 * (src/main/vendors/claude/query.ts).
 */
export function draftOneShotFromEnv(env: NodeJS.ProcessEnv = process.env): OneShot {
  if (env.WORFY_AGENT !== 'fake') return (prompt, opts) => vendorDriver(DRAFT_VENDOR).oneShot(prompt, opts)
  const log = env.WORFY_AGENT_LOG
  const fake = fakeQueryFactory({
    scriptsDir: env.WORFY_AGENT_SCRIPTS ?? join(app.getAppPath(), 'test', 'fixtures', 'agent-scripts'),
    script: env.WORFY_DRAFT_SCRIPT ?? 'profile-draft',
    record: log ? (call) => appendFileSync(log, `${JSON.stringify({ draft: true, ...call })}\n`) : undefined,
  })
  return claudeOneShotOver((request) => fake(request))
}

/**
 * The app's gh, as the PR badges run it (src/main/ipc/checks.ts): WORFY_GH (a stub in tests) with
 * the app's own environment, else `gh` with the login shell's environment.
 */
function appGh(): GhProgram {
  const stub = process.env.WORFY_GH
  return stub ? { command: stub, env: () => Promise.resolve(process.env) } : { env: async () => (await agentEnv()).env }
}

let sharedConnector: ProjectConnector | undefined

function connector(): ProjectConnector {
  sharedConnector ??= new ProjectConnector({
    git: runGitAsChecked,
    gh: ghRunner(appGh()),
    profile: async (cwd, args) => profileRunner(claudeHome(), (await agentEnv()).env)(cwd, args),
    gateRegistries,
    connect: appConnectScript(),
    harness: () => appInstaller().status(),
    oneShot: draftOneShotFromEnv(),
    // Outside every Project, as the story request (ipc/stories.ts): no Session of the Project is left behind.
    runDir: () => assistDir(dataRoot()),
    draftSchema: () => JSON.parse(readFileSync(join(bundledHarnessDir(), 'profiles', 'draft.schema.json'), 'utf8')) as Record<string, unknown>,
    add: async (root, options) => {
      const added = await store.add(root, options)
      return added.status === 'added' ? { status: 'added', projectId: added.project.id, notice: added.notice } : added
    },
  })
  return sharedConnector
}

// ── the team reviewer (worfy-human-review ticket 09, src/main/projects/review-offer.ts) ─────────

/** The Profile folder of the Project at `root`, through the Harness on the machine. */
const appProfileDir = async (root: string): Promise<string> => readProfileDir(profileRunner(claudeHome(), await harnessScriptEnv()), root)

/** GH_TOKEN of the Profile's GitHub account, as the PR badges take it; none when the Profile names no account, and no probe when it could not be read. */
async function reviewGhEnv(root: string): Promise<Record<string, string>> {
  const env = await harnessScriptEnv()
  const account = async (folder: string): Promise<string | null> => accountForGh(await readGithubAccount({ root: folder, claudeHome: claudeHome(), env, log: () => undefined }))
  const token = await accountAuth({ account, run: ghRunner(appGh()) })(root)
  return token.GH_TOKEN === undefined ? {} : { GH_TOKEN: token.GH_TOKEN }
}

/**
 * The probe's environment: the Harness scripts' one, and with WORFY_GH (the gh stand-in of the tests)
 * that same program as review-history's gh, so a test's probe never reaches GitHub either.
 */
async function probeEnv(): Promise<Record<string, string | undefined>> {
  const stub = process.env.WORFY_GH
  return { ...(await harnessScriptEnv()), ...(stub ? { REVIEW_HISTORY_GH: stub } : {}) }
}

const probe = probeRunner({ harness: () => locateHarness(harnessHomes(claudeHome())), env: probeEnv, ghEnv: reviewGhEnv, signal: quitSignal })

/** The offers still asking the Harness; a test waits for them with settleReviewOffers. */
const offering = new Set<Promise<boolean>>()

/**
 * The offer for a Project just put into the list, in the background: only for a folder new to the
 * list (`before`: the ids listed before the add). The windows hear projects.reviewer.offer.
 */
function offerAfterAdd(projectId: string, before: ReadonlySet<string>): void {
  if (before.has(projectId)) return
  const root = store.get(projectId).path
  const task = offerTeamReviewer(
    {
      probe,
      answered: (id) => readProjectSettings(store.dataDir(store.get(id).id)).humanReview?.offer === 'later',
      profileDir: appProfileDir,
      emit: (id) => toEveryWindow((client) => emit(client, projectsReviewerOffer, { projectId: id })),
      health: appGithubHealth('team reviewer probe'),
    },
    projectId,
    root,
  ).finally(() => offering.delete(task))
  offering.add(task)
}

/** Settles when every offer started so far has answered; for tests. */
export async function settleReviewOffers(): Promise<void> {
  while (offering.size > 0) await Promise.all([...offering])
}

const listedIds = (): Set<string> => new Set(store.list().map((project) => project.id))

/** The id of the Project a ProjectStore add put into the list; null for a rejected folder. */
const addedProjectId = (result: Awaited<ReturnType<typeof store.add>>): string | null => (result.status === 'added' ? result.project.id : null)

/**
 * An add of "Add project", with the Vendor accounts it chose (worfy-accounts ticket 05, owner's decision 14), each
 * checked first to be one of this Machine's accounts of its Vendor. `add` leaves the active Project as it is. A Project
 * new to the list gets the accounts written into its settings, and only then is it made active: its Orchestrator, which
 * starts when the Project becomes active, already runs on them. A Project already in the list keeps its own account: a
 * change goes through projects.accounts.set, with its confirmation. A call of a Linked machine never makes the Project
 * active here. Nor does one here while a page of the active Project may hold unsaved changes (worfy-polish ticket 536):
 * the window then opens the new Project itself, and asks first.
 */
async function addWithAccounts<T>(
  chosen: Partial<Record<VendorId, string>> | undefined,
  remote: boolean,
  add: () => Promise<T>,
  addedId: (result: T) => string | null,
): Promise<T> {
  const accounts = chosen === undefined || Object.keys(chosen).length === 0 ? null : appProjectAccounts().checked(chosen)
  const before = listedIds()
  const result = await add()
  const id = addedId(result)
  if (id === null) return result
  if (accounts !== null && !before.has(id)) appProjectAccounts().bindNew(id, accounts)
  if (!remote) await openUnlessUnsaved(store, id, (projectId) => liveBrowsers().leaving(projectId))
  return result
}

// ── "Remove project…" (worfy-polish ticket 79, src/main/projects/remove.ts) ─────────────────────

/**
 * Takes the Project out of the list. A list the system refuses to write is said in the words of a person: the error's own
 * text names projects.json by its path. Any other refusal (the active Project, an unknown id) keeps its words. Either way
 * the Project is still listed.
 */
function removeFromList(id: string, options?: { keepActive: boolean }): void {
  try {
    store.remove(id, options)
  } catch (error) {
    if (typeof (error as NodeJS.ErrnoException).code !== 'string') throw error
    console.error('[projects] could not write the list of Projects', error)
    throw new Error(`worfy could not write its list of Projects: ${saveFailure(error)}. The Project stays in the list.`, { cause: error })
  }
}

/** The removal's Project list, gate registry and bin/profile; the Orchestrators, watches and Sessions are added per removal. */
const removalBase = (): Omit<ProjectRemovalDeps, 'stopOrchestrators' | 'holdWatches' | 'sessions'> => ({
  projects: {
    get: (id) => store.get(id),
    list: () => store.list(),
    saveCanvas: (id) => layoutStore().flush(id),
    // As projects.remove does: the Layout, written while the Project is listed (saveCanvas), is forgotten once it is out.
    remove: (id) => {
      removeFromList(id)
      layoutStore().forget(id)
    },
  },
  harnessHome: () => locateHarness(harnessHomes(claudeHome())).harnessHome,
  profileDir: appProfileDir,
  registeredRepos: gateRegistryRepos(() => locateHarness(harnessHomes(claudeHome())).gateDir),
  gateEntries: async () => (await readGateConfig(locateHarness(harnessHomes(claudeHome())).gateDir))?.repos ?? null,
  connect: appConnectScript(),
})

let remover: ProjectRemover | undefined

/**
 * The app's remover, made on the first call. The Orchestrators, the Session registry and the
 * Tickets and documents hubs are imported on a removal, not with this module: loading the list's
 * handlers starts none of them.
 */
function projectRemover(): ProjectRemover {
  remover ??= new ProjectRemover(async () => {
    const [{ keepClosed, sharedOrchestrators }, { sharedRegistry }, { workflowHub }, { docsHub }] = await Promise.all([
      import('../agent/app-orchestrators'),
      import('../agent/app-registry'),
      import('./workflow'),
      import('./docs'),
    ])
    const registry = sharedRegistry()
    return {
      ...removalBase(),
      // The Tickets watch is keyed by the Project's folder, the documents' by its id.
      holdWatches: async (projects) => {
        const holds = await Promise.all(projects.flatMap((project) => [workflowHub.hold(project.path), docsHub.hold(project.id)]))
        return async () => {
          await Promise.all(holds.map((watchAgain) => watchAgain()))
        }
      },
      stopOrchestrators: (projectIds) => {
        sharedOrchestrators().retain(new Set(store.list().map((project) => project.id).filter((id) => !projectIds.includes(id))))
        const releases = projectIds.map((id) => keepClosed(id))
        return () => {
          for (const release of releases) release()
        }
      },
      sessions: {
        list: () => registry.list().map(({ sessionId, cwd }) => ({ sessionId, cwd })),
        close: async (sessionId) => {
          let session: ReturnType<typeof registry.get>
          try {
            session = registry.get(sessionId)
          } catch {
            // Closed meanwhile.
            return
          }
          registry.noteInput(sessionId, 'closed the Session (Remove project)')
          session.close()
          await session.exited()
        },
      },
    }
  })
  return remover
}

/** The default Workflow folder of the Project's Profile, or why there is none to show. */
async function defaultWorkflowFolder(id: string): Promise<string> {
  const preview = await removalPreview(removalBase(), id)
  if (preview.status === 'refused') throw new Error(preview.reason)
  if (preview.workflowFolder === null || !preview.workflowFolder.inside) throw new Error(`the Profile ${preview.profile} has no Workflow folder inside its folder`)
  return preview.workflowFolder.path
}

// "Sign in with gh" of the account step: `gh auth login` in a pseudo-terminal of its own, through
// the Terminal Nodes' registry (replay, size, SIGHUP then SIGKILL on close), but with gh itself as
// the process instead of a shell: there is no Project and no Canvas yet when a Project is being
// connected. One sign-in per id; it ends when the dialog closes it, when the window that opened it
// goes, or when the app quits.

let appSignIns: TerminalRegistry | null = null

function signIns(): TerminalRegistry {
  if (appSignIns !== null) return appSignIns
  const registry = signInRegistry(appGh())
  app.on('will-quit', () => void registry.closeAll().catch((error: unknown) => console.warn('[projects] ending the gh sign-in failed', error)))
  appSignIns = registry
  return registry
}

const watchedSignIn = new WeakSet<Client>()

/** The client's sign-ins end when it goes. */
function watchSignIn(client: Client): void {
  if (watchedSignIn.has(client)) return
  watchedSignIn.add(client)
  client.once('destroyed', () => void signIns().leave(client).catch((error: unknown) => console.warn('[projects] ending the gh sign-in of a closed window failed', error)))
}

/** The writes of Connect, for the dialog of a Linked machine whose wait for one the link gave up (worfy-polish ticket 435). */
const writes = new FollowedCalls<InvokeOutput<'projects.connect.write'>>()

/** The list after an add, with the added Project's view. */
async function addedView(projectId: string, notice: string | null, event: { readonly sender?: unknown }) {
  // A folder that names a Project local to this Machine in a way the link adapter did not catch
  // (another spelling of it) is refused to a Linked machine here, before its view goes out.
  const stored = store.find(projectId)
  if (stored?.localOnly === true && isRemoteCall(event)) throw new Error(localProjectRefusal(stored.name))
  const states = await store.states()
  const project = states.all.projects.find((item) => item.id === projectId)
  if (!project) throw new Error(`the added Project ${projectId} is not in the list`)
  return { status: 'added' as const, project, notice, state: visibleTo(event, states) }
}

/**
 * The list as the caller may see it: a Linked machine's call gets it without the Projects local to
 * this Machine (ProjectStore.states), a window's call gets it whole.
 */
function visibleTo(event: { readonly sender?: unknown }, states: { all: ProjectsState; linked: ProjectsState }): ProjectsState {
  return isRemoteCall(event) ? states.linked : states.all
}

// The link adapter refuses a call, and a link client an event, that names one of these (link/caller.ts).
setLocalProjects(() => store.list().filter((project) => project.localOnly === true))

/** An event to the window that asked; a window already gone is skipped. */
function toSender(sender: EventTarget & { isDestroyed?: () => boolean }, send: (target: EventTarget) => void): void {
  if (sender.isDestroyed?.() === true) return
  try {
    send(sender)
  } catch (error) {
    console.warn('[projects] could not send to the window', error)
  }
}

// Every client hears about every change, whoever made it: a select from one window, or a later
// part of main that switches the Project. A client keeps the state with the highest revision, so
// two broadcasts that finish out of order do not roll the list back.
// A client of a link connection gets the list without the Projects local to this Machine.
store.onChange(() => {
  void store
    .states()
    .then((states) => {
      toEveryWindow((client) => emit(client, projectsChanged, visibleTo({ sender: client }, states)))
    })
    .catch((error: unknown) => console.error('[projects] could not broadcast the change', error))
})

export default [
  defineHandler(projectsPickFolder, async (input, { event }) => {
    const options: Electron.OpenDialogOptions =
      input?.purpose === 'workflow-folder'
        ? {
            title: 'Workflow folder',
            message: 'Choose the folder for the tickets, specs, ADRs and the state file of the project',
            buttonLabel: 'Choose',
            properties: ['openDirectory', 'createDirectory'],
          }
        : {
            title: 'Add project',
            message: 'Choose the folder of a git repository, or the folder above the repositories of one project',
            buttonLabel: 'Add project',
            properties: ['openDirectory', 'createDirectory'],
          }
    const owner = BrowserWindow.fromWebContents(event.sender)
    const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options)
    return { path: result.canceled ? null : (result.filePaths[0] ?? null) }
  }),

  defineHandler(projectsList, async (_input, { event }) => visibleTo(event, await store.states())),

  // The folders of a folder of this Machine (worfy-link ticket 11): "Add project" of a Linked
  // machine's screen picks a folder here this way. The whole disk, from the home folder; reads names only.
  defineHandler(projectsBrowse, ({ path }) => browseFolder(path)),

  // A Linked machine adds and removes Projects without switching the active one: that is the state
  // of this Machine's screens (projects.select is not open to it at all).
  defineHandler(projectsAdd, async ({ path, vendorAccounts }, { event }) => {
    const result = await addWithAccounts(vendorAccounts, isRemoteCall(event), () => store.add(path, { keepActive: true }), addedProjectId)
    if (result.status === 'rejected') return result
    return addedView(result.project.id, result.notice, event)
  }),

  // Connecting a Project: this Machine's screens, and a Linked machine while access is on
  // (worfy-link ticket 11). A folder a Linked machine adds does not become the active Project here.
  defineHandler(projectsConnectInspect, async ({ path, vendorAccounts }, { event }) => {
    const inspected = await connector().inspect(path)
    if (inspected.status === 'rejected') return inspected
    if (inspected.status === 'new') return { status: 'new' as const, folder: inspected.folder, harnessHome: harnessHome() }
    // The Harness knows the folder: it goes into the list as projects.add puts it, with its notices.
    const before = listedIds()
    const added = await addWithAccounts(vendorAccounts, isRemoteCall(event), () => store.add(path, { keepActive: true }), addedProjectId)
    if (added.status === 'rejected') return added
    const view = await addedView(added.project.id, added.notice, event)
    offerAfterAdd(added.project.id, before)
    return view
  }),

  // `follow`: the link lost the answer to the window (worfy-polish ticket 435); the end of the same draft, and no second one.
  defineHandler(projectsConnectDraft, async (input, { event }) =>
    'follow' in input
      ? ((await connector().followDraft(input.draftId)) ?? { status: 'unknown' as const })
      : connector().draft(input, (text) => toSender(event.sender, (target) => emit(target, projectsConnectActivity, { draftId: input.draftId, text }))),
  ),

  defineHandler(projectsConnectStop, ({ draftId }) => ({ stopped: connector().stop(draftId) })),

  defineHandler(projectsConnectCheck, async ({ draft }) => ({ issues: await connector().check(draft) })),

  defineHandler(projectsConnectWrite, async (input, { event }) => {
    if ('follow' in input) return (await writes.follow(input.writeId)) ?? { status: 'unknown' as const }
    const { root, draft, vendorAccounts, writeId } = input
    const write = async () => {
      const before = listedIds()
      const written = await addWithAccounts(vendorAccounts, isRemoteCall(event), () => connector().write(root, draft, { keepActive: true }), (result) =>
        result.status === 'added' ? result.projectId : null,
      )
      if (written.status !== 'added') return written
      const view = await addedView(written.projectId, written.notice, event)
      offerAfterAdd(written.projectId, before)
      return view
    }
    // An older worfy on a Linked machine names no writeId.
    return writeId === undefined ? write() : writes.run(writeId, write)
  }),

  defineHandler(projectsConnectAccounts, ({ root }) => connector().accounts(root)),

  defineHandler(projectsConnectSignIn, async ({ signInId, cols, rows }, { event }) => {
    const client = clientOf(event)
    if (client === undefined || client.isDestroyed()) throw new Error('projects.connect.signIn needs the window that calls it')
    // A token variable in gh's environment overrides any account gh would store: no sign-in, but why and the command (ticket 07).
    const blocked = signInBlock(await appGh().env(), process.platform)
    if (blocked !== null) return { blocked, replay: '', end: 0, exited: null }
    watchSignIn(client)
    const alive = (): boolean => !client.isDestroyed()
    const opened = await signIns().open(signInId, { cwd: homedir(), cols, rows }, client, {
      output: (data, end) => {
        if (alive()) emit(client, projectsConnectSignInOutput, { signInId, data, end })
      },
      exit: (exitCode, signal) => {
        if (alive()) emit(client, projectsConnectSignInExit, { signInId, exitCode, signal })
      },
      started: () => undefined,
    })
    if (client.isDestroyed()) void signIns().leave(client)
    return { replay: opened.replay, end: opened.end, sizes: opened.sizes, exited: opened.exited }
  }),

  defineHandler(projectsConnectSignInInput, ({ signInId, data, reply }, { event }) => {
    signIns().write(signInId, data, clientOf(event), { reply: reply === true })
  }),

  defineHandler(projectsConnectSignInResize, ({ signInId, cols, rows }, { event }) => {
    signIns().resize(signInId, cols, rows, clientOf(event))
  }),

  defineHandler(projectsConnectSignInClose, async ({ signInId }) => {
    await signIns().close(signInId)
  }),

  defineHandler(projectsSelect, ({ id }) => {
    store.select(id)
    return store.state()
  }),

  defineHandler(projectsPause, async ({ id, paused }, { event }) => {
    store.setPaused(id, paused)
    return visibleTo(event, await store.states())
  }),

  // The Layout is written a moment after its last change, to a path the list of Projects gives:
  // what is still waiting is written now, while the Project is in the list, and its Layout is
  // forgotten once it is out (worfy-windows ticket 31). A Layout that cannot be written keeps the
  // Project in the list until the person agrees to lose it (worfy-polish ticket 464). A refused remove
  // (that one, or a Linked machine and the active Project) throws before the forget; the write before
  // it changes nothing.
  defineHandler(projectsRemove, async ({ id, loseCanvas }, { event }) => {
    const unsaved = layoutStore().flush(id)
    if (unsaved !== null && loseCanvas !== true) throw new Error(`${CANVAS_NOT_SAVED}${unsaved}. The Project stays in the list.`)
    removeFromList(id, { keepActive: isRemoteCall(event) })
    layoutStore().forget(id)
    return visibleTo(event, await store.states())
  }),

  defineHandler(projectsRemovalPreview, ({ id }) => removalPreview(removalBase(), id)),

  // `local`: a Linked machine never reaches these three, so the state is this Machine's own list.
  defineHandler(projectsRemoveProject, async ({ id, confirmed, loseCanvas }) => {
    const result = await projectRemover().remove(id, confirmed, loseCanvas)
    if (result.status === 'refused') return result
    return { status: 'removed' as const, state: await store.state(), notes: result.notes }
  }),

  defineHandler(projectsRemovalReveal, async ({ id }) => {
    const path = await defaultWorkflowFolder(id)
    shell.showItemInFolder(path)
    return { path }
  }),

  // A screen of a Linked machine shows a Project of this Machine (worfy-link ticket 09): its
  // Orchestrator and documents stay open (projects/holds.ts); the active Project stays as it is.
  defineHandler(projectsHold, ({ screen, projectId }, { event }) => {
    const client = clientOf(event)
    if (client === undefined) throw new Error('the call came from no client')
    // Only a Project of the list: an unknown id throws here.
    const id = projectId === null ? null : store.get(projectId).id
    if (!projectHolds().set(client, screen, id)) throw new Error('the client is gone')
    return { projectId: id }
  }),

  defineHandler(projectsSettingsGet, ({ id }) => readProjectSettings(store.dataDir(store.get(id).id))),

  // The defaults of the Harness on the machine now: the old one's or the plugin's (worfy-harness ticket 12).
  defineHandler(projectsSettingsDefaults, () => defaultProjectSettings(currentHarness().kind)),

  defineHandler(projectsSettingsSet, ({ id, settings }) => {
    const dataDir = store.dataDir(store.get(id).id)
    const saved = writeProjectSettings(dataDir, savedByHand(dataDir, settings))
    toEveryWindow((client) => emit(client, projectsSettingsChanged, { id, settings: saved }))
    return saved
  }),

  // The own word list of Masking, in plain text: `local` channels, kept in the word store and never in settings.json.
  defineHandler(projectsMaskingWordsGet, ({ id }) => {
    try {
      return { words: projectWords().words(store.get(id).id) }
    } catch (error) {
      // Lost for good, and said so: a Save starts the list again. A file that cannot be opened now may be read later.
      if (error instanceof OwnWordsLost) return { words: [], lost: error.message }
      throw error
    }
  }),

  defineHandler(projectsMaskingWordsSet, ({ id, words }) => {
    const refusal = wordsRefusal(projectWords(), store.get(id).id, words)
    if (refusal !== null) throw new Error(refusal)
    const saved = writeProjectWords(projectWords(), store.get(id).id, words)
    // «Save» writes the settings first and tells them, and the words after that: who asks what Masking hides has to ask
    // again now (the shield of a message, Triage of a Jira epic). The list itself is not told.
    try {
      const settings = readProjectSettings(store.dataDir(id))
      toEveryWindow((client) => emit(client, projectsSettingsChanged, { id, settings }))
    } catch (error) {
      // The words are saved all the same.
      console.warn('[projects] the saved own words were not told to the windows', (error as NodeJS.ErrnoException).code ?? 'unknown error')
    }
    return { words: saved }
  }),

  // The team reviewer (worfy-human-review ticket 09): its state in the Profile's private folder,
  // "Build", "Delete", and "Later" of the offer.
  defineHandler(projectsReviewerGet, async ({ id }) => {
    const root = store.get(id).path
    try {
      return readTeamReviewer(privateFolder(await appProfileDir(root)))
    } catch (error) {
      return { status: 'unavailable' as const, reason: error instanceof Error ? error.message : String(error) }
    }
  }),

  defineHandler(projectsReviewerBuild, async ({ id, refresh }) => {
    const { sharedLauncher } = await import('./actions')
    const projectId = store.get(id).id
    const { nodeId, sessionId } = sharedLauncher().buildTeamReviewer(projectId, { refresh: refresh === true })
    // The offer still on screen in a window would start a second Session (worfy-polish ticket 360).
    toEveryWindow((client) => emit(client, projectsReviewerBuilding, { projectId }))
    return { nodeId, sessionId }
  }),

  defineHandler(projectsReviewerDelete, async ({ id }) => {
    const profileDir = await appProfileDir(store.get(id).path)
    deleteTeamReviewer(profileDir)
    return readTeamReviewer(privateFolder(profileDir))
  }),

  defineHandler(projectsReviewerLater, ({ id }) => {
    const saved = writeHumanReviewOffer(store.dataDir(store.get(id).id), 'later')
    toEveryWindow((client) => emit(client, projectsSettingsChanged, { id, settings: saved }))
    return saved
  }),

  // The reminder to update the team reviewer (worfy-human-review ticket 10), asked by a window that
  // made the Project active; a due one is recorded in the Project's settings first.
  defineHandler(projectsReviewerRemind, async ({ id }) => {
    const project = store.get(id)
    const dataDir = store.dataDir(project.id)
    const due = await remindTeamReviewer(
      {
        profileDir: appProfileDir,
        remindedAt: () => readProjectSettings(dataDir).humanReview?.remindedAt,
        remember: (_projectId, at) => {
          const saved = writeHumanReviewReminder(dataDir, at)
          toEveryWindow((client) => emit(client, projectsSettingsChanged, { id, settings: saved }))
        },
      },
      project.id,
      project.path,
    )
    return { due }
  }),
] satisfies HandlerModule
