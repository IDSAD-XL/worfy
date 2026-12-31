// Handlers of the `agent` domain (src/shared/ipc/agent.ts). A Session started by `agent.start`
// belongs to the app, not to the window that asked for it (ADR-0053, point 4), like the Sessions of
// Session Nodes and the Orchestrator: its events go to every client of the app (src/main/broadcast.ts),
// and closing a window or dropping a connection does not close it. It closes on `agent.close` or
// when worfy quits (closeAll on will-quit, src/main/agent/app-registry.ts). The app's registry and
// how it starts Claude Code (or the fake agent) live in src/main/agent/app-registry.ts.
//
// Attachments (ticket 20) are checked here: agent.attach and agent.attachPick make them (copies of
// files from outside the Project go into the Project's data folder, attachments.ts, ADR-0005), and
// agent.send checks again what the renderer hands back before the Session gets it (recheck), and
// keeps a copy of each image it sends (keepImages, worfy-ui ticket 28).
//
// An Autopilot command typed in a chat (`/worfy:epic-wave …`, worfy-flight-recorder ticket 22,
// src/shared/autopilot/chat-command.ts) does not reach the agent: agent.send starts Autopilot through
// the app's one start from a chat (startFromChat, src/main/autopilot/chat-start.ts) and answers what
// became of it. No confirmation: the person typed it. It is not told to the input observers either,
// since nothing reached the Session (a running run would journal it as a person stepping in). A queue
// (`epics A, B`, `accepted`; worfy-autopilot-queue ticket 15) starts the same way: `accepted` is read
// here from a fresh workflow model (acceptedEpics), and a queue typed wrong is refused in words. Only
// agent.send is read so: the Waves Autopilot sends go to the Session directly (session.send).
//
// A side question (worfy-polish ticket 181) is asked by agent.sideQuestion, beside the messages: it takes no turn among
// them and is not told to the input observers, since the agent's conversation does not see it (a running run would
// journal it as a person stepping in). Its text and its answer go into no log. A `/btw` message that comes by agent.send
// (the field of a Session Node) is refused: Claude Code does not run it there, and it would be a message of the person.
//
// A Linked machine gets a Session's events, side answers, open requests, queue and MCP servers masked
// (src/main/agent/client-events.ts, audit-2026-12-21 ticket 11); a window of this Machine gets them as they are.
//
// agent.maskingTable (worfy-prompt-privacy ticket 08) reads a Session's table of Masking from the store
// (src/main/masking/store.ts), the file it survives a restart in, for the chat of a window on this Machine.
import { readFile, stat } from 'node:fs/promises'
import * as nativePath from 'node:path'
import { basename, join } from 'node:path'
import type { WebContents } from 'electron'
import { sharedRegistry } from '../agent/app-registry'
import { attach, attachmentImagesDir, recheck, type AttachTarget } from '../agent/attachments'
import { CONTROLS_SHAPE, errorTextForLinked, everyClientSink, maskedForLinked, MCP_ANSWER_SHAPE, NOT_SHOWN, picksFromLinked, requestsForLinked, sendToClients, serversFromLinked, TEXT_SHAPE, type Broadcast, type NamedProject } from '../agent/client-events'
import { dropDraftImages, keepDraftImage, keepImages } from '../agent/draft-images'
import { followSessions } from '../agent/follow'
import { closeRefusal, queueRefusal } from '../agent/resume'
import type { McpActionAnswer, Session, SessionRegistry } from '../agent/session'
import type { HistoryShape } from '../agent/session/masking'
import type { ChatStartAnswer, ChatStartRequest } from '../autopilot/chat-start'
import { toEveryWindow } from '../broadcast'
import { clientOf } from '../clients'
import { FollowedCalls } from '../followed-calls'
import { harnessScriptEnv } from '../harness/script-env'
import { insideProjects, isRemoteCall, localProjectOf, setErrorMasking, setSessionFolders } from '../link/caller'
import { maskedCopiesDir } from '../masking/copies'
import { appMaskingStore, type MaskingStore } from '../masking/store'
import { projectOfFolder } from '../projects/project-of-folder'
import { projectStore } from '../projects/store'
import { leadsToRemote } from '../remote-links'
import { claudeHome, dataRoot } from '../storage/paths'
import { projectLayouts } from '../workflow/folder'
import { readWorkflow } from '../workflow/reader'
import {
  agentAnswerQuestion,
  agentAttach,
  agentAttachPick,
  agentDraftImages,
  agentCapabilities,
  agentClose,
  agentCommands,
  agentConfigure,
  agentControls,
  agentFollow,
  agentInterrupt,
  agentList,
  agentMaskAlways,
  agentMaskingInput,
  agentMaskingTable,
  agentMaskPaste,
  agentMaskPiece,
  agentMaskPreview,
  agentMaskReview,
  agentMcp,
  agentMcpAction,
  agentMcpAllowAll,
  agentMoveToBackground,
  agentModels,
  agentPermission,
  agentQueueRemove,
  agentQueueSend,
  agentRequests,
  agentRestart,
  agentSend,
  agentSideAnswer,
  agentSideQuestion,
  agentStart,
  type ChatCommandAnswer,
} from '../../shared/ipc/agent'
import { INTERRUPT_ENDS, tasksWouldEnd } from '../../shared/agent/background-tasks'
import { MAX_ATTACHMENTS, tooManyAttachments, type Attachment, type AttachResult } from '../../shared/agent/attachments'
import type { SettingsChange } from '../../shared/agent/settings'
import { SIDE_QUESTION_ELSEWHERE, sideQuestionIn } from '../../shared/agent/side-question'
import { chatStartedText, parseChatCommand, type ChatCommand } from '../../shared/autopilot/chat-command'
import { MAX_QUEUE_EPICS } from '../../shared/autopilot/epic-queue'
import { acceptedEpics } from '../../shared/workflow/accepted-epics'
import type { WorkflowModel } from '../../shared/workflow/types'
import { waveTickets } from '../../shared/workflow/wave-plan'
import { defineHandler, type HandlerModule } from './index'
import { profileSetRunner, type ProfileSetRunner } from './pipeline'
import { allowMcpServer, allowMcpServers } from './profile-edit'

export { everyClientSink, type Broadcast }

/** What a followed action on an MCP server answers when main knows none under its id. */
export const MCP_ACTION_UNKNOWN = 'how it ended is not known: worfy was started again meanwhile'

/** Why the input field's Masking refuses a Linked machine (worfy-prompt-privacy ticket 06). */
export const MASKING_STAYS_HERE = 'the real values of a Session stay on this Machine'

async function assertDirectory(path: string): Promise<void> {
  const info = await stat(path).catch(() => null)
  if (!info?.isDirectory()) throw new Error(`${path} is not a directory`)
}

/** What the attachment handlers need besides the registry; tests pass their own. */
export interface AttachDeps {
  /** Where the attachments of a Session in `cwd` come from and go to. */
  target(cwd: string): AttachTarget
  /** Asks the user for files to attach; the absolute paths picked, none when cancelled. */
  pickFiles(owner: WebContents): Promise<string[]>
  /** Where the copies of sent images go (attachmentImagesDir); the window shows them from there (worfy-image://). */
  imagesDir(): string
}

/** The app's attachments: copies go to `<Project data folder>/attachments`, or `<data root>/attachments` outside every Project. */
export const appAttachDeps: AttachDeps = {
  target: (cwd) => {
    const project = projectOfFolder(projectStore().list(), cwd)
    const dataDir = project ? projectStore().dataDir(project.id) : dataRoot()
    return { projectRoot: project?.path ?? null, cwd, attachmentsDir: join(dataDir, 'attachments'), maskedDir: maskedCopiesDir(dataRoot()) }
  },
  pickFiles: async (owner) => {
    // Read at call time: e2e runs replace dialog.showOpenDialog to answer without a real dialog.
    const { BrowserWindow, dialog } = await import('electron')
    const options: Electron.OpenDialogOptions = { title: 'Attach files', properties: ['openFile', 'multiSelections'] }
    const window = BrowserWindow.fromWebContents(owner)
    const result = await (window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options))
    return result.canceled ? [] : result.filePaths
  },
  imagesDir: () => attachmentImagesDir(dataRoot()),
}

/** What an Autopilot command typed in a chat needs besides the registry; tests pass their own. */
export interface ChatCommandDeps {
  /** The Project of a Session's folder; null outside every Project. */
  projectOf(cwd: string): string | null
  /** The app's one start from a chat (sharedChatStarts().startFromChat, src/main/ipc/autopilot.ts). */
  start(request: ChatStartRequest): Promise<ChatStartAnswer>
  /** A fresh read of the Project's workflow model. */
  workflow(projectId: string): Promise<WorkflowModel>
  /** The text of the Epic's spec.md; null when there is none or it cannot be read. */
  spec(projectId: string, epic: string): Promise<string | null>
}

/** The refusal of a command typed in a Session that is in no Project: Autopilot runs over a Project's Epic. */
export const OUTSIDE_PROJECTS = 'Autopilot starts only in a Session of a Project'

/**
 * The text of the Epic's spec.md, from the Tickets root of the Project's layout (src/main/workflow/folder.ts);
 * null when the layout is unknown, the file is missing, or a link on its way leads off this machine
 * (a link to a share in a checked-out repository; src/main/remote-links.ts).
 */
export async function readEpicSpec(root: string, epic: string): Promise<string | null> {
  const layout = await projectLayouts().get(root)
  if (layout.failed) return null
  const path = join(layout.ticketsRoot, epic, 'spec.md')
  if (await leadsToRemote(path, [root, layout.ticketsRoot], { paths: nativePath })) return null
  return readFile(path, 'utf8').catch(() => null)
}

/** The app's: its Projects, its one start from a chat, and the workflow as the Autopilot reads it. */
export const appChatCommands: ChatCommandDeps = {
  projectOf: (cwd) => projectOfFolder(projectStore().list(), cwd)?.id ?? null,
  // Read at call time: src/main/ipc/autopilot.ts brings the whole Autopilot with it.
  start: async (request) => (await import('./autopilot')).sharedChatStarts().startFromChat(request),
  workflow: async (projectId) => (await readWorkflow({ root: projectStore().get(projectId).path, claudeHome: claudeHome(), env: harnessScriptEnv })).model,
  spec: (projectId, epic) => readEpicSpec(projectStore().get(projectId).path, epic),
}

/** The refusal of `accepted` when the Project has no accepted Epic with a ready Ticket. */
export const NO_ACCEPTED_EPICS = 'No Epic of this Project is accepted by the owner and has a ready Ticket: nothing to start'

/** The refusal of `accepted` when more Epics are accepted than one queue holds. */
export const tooManyAccepted = (count: number): string =>
  `${count} accepted Epics have a ready Ticket, more than a queue holds (${MAX_QUEUE_EPICS}): name the ones to run with epics A, B, …`

/** The Epic a command names first, for its answer; none before `accepted` is read, or for a queue typed wrong. */
const firstEpic = (command: ChatCommand): string =>
  command.kind === 'epics' ? command.epics[0]! : command.kind === 'accepted' || command.kind === 'invalid' ? '' : command.epic

const hasEpic = (model: WorkflowModel, epic: string): boolean => model.epics.some((each) => each.epic === epic) || model.tickets.some((each) => each.epic === epic)

/**
 * Starts Autopilot for a command typed in `session`, and says what became of it; null when the
 * command is an Epic named alone that the Project does not have (or whose workflow cannot be read):
 * that word was meant for the agent.
 */
async function startCommand(chat: ChatCommandDeps, command: ChatCommand, session: Session): Promise<ChatCommandAnswer | null> {
  let epic = firstEpic(command)
  const bare = command.kind === 'epic' && command.bare
  const refused = (message: string): ChatCommandAnswer => ({ kind: 'refused', epic, message })
  if (command.kind === 'invalid') return refused(command.message)
  const projectId = chat.projectOf(session.cwd)
  if (projectId === null) return bare ? null : refused(OUTSIDE_PROJECTS)
  let tickets: number[] | undefined
  let epics: string[] | undefined
  if (command.kind === 'epics') {
    epics = command.epics
  } else if (command.kind === 'accepted') {
    const model = await chat.workflow(projectId)
    if (model.error !== null) return refused(`Cannot read the workflow: ${model.error.message}`)
    const accepted = acceptedEpics(model).map((each) => each.epic)
    if (accepted.length === 0) return refused(NO_ACCEPTED_EPICS)
    if (accepted.length > MAX_QUEUE_EPICS) return refused(tooManyAccepted(accepted.length))
    epic = accepted[0]!
    epics = accepted
  } else if (bare) {
    const model = await chat.workflow(projectId).catch(() => null)
    if (model === null || model.error !== null || !hasEpic(model, epic)) return null
  } else if (command.kind === 'tickets') {
    tickets = command.tickets
  } else if (command.kind === 'wave') {
    const [spec, model] = await Promise.all([chat.spec(projectId, epic), chat.workflow(projectId)])
    if (model.error !== null) return refused(`Cannot read the workflow: ${model.error.message}`)
    const wave = waveTickets(spec, epic, command.wave, model.tickets)
    if (!wave.ok) return refused(wave.message)
    tickets = wave.tickets
  }
  // A queue of one is the Epic alone, as the button starts it.
  const queue = epics !== undefined && epics.length > 1 ? { epics } : {}
  const answer = await chat.start({ projectId, epic, ...queue, ...(tickets === undefined ? {} : { tickets }), by: 'command', session: session.id })
  if (answer.kind === 'started') return { kind: 'started', epic, message: chatStartedText(epic, epics) }
  return { kind: answer.kind, epic, message: answer.message }
}

/** What a settings change touches, for the journal: `model`, `effort and permission mode`, … */
function configured(change: SettingsChange): string {
  const names = [change.model !== undefined && 'model', change.effort !== undefined && 'effort', change.permissionMode !== undefined && 'permission mode'].filter(
    (name): name is string => typeof name === 'string',
  )
  if (names.length === 0) return 'settings'
  return names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`
}

/**
 * The handlers over a registry; tests pass their own registry with the fake agent. Every action a
 * person takes on a live Session is told to the registry's input observers first (noteInput); a
 * message, when its turn among the Session's messages comes, right before the Session gets it.
 */
/**
 * The folder the Allow writes of a Session in `cwd` queue under (allowMcpServer): the root of its Project
 * (projectOfFolder) — a Session in a worktree, wherever it lies, shares its main checkout's queue — or the
 * folder itself outside every Project.
 */
export function allowQueueKey(cwd: string, projects: readonly { readonly path: string }[]): string {
  return projectOfFolder(projects, cwd)?.path ?? cwd
}

export function agentHandlers(
  registry: () => SessionRegistry,
  attachments: AttachDeps = appAttachDeps,
  clients: Broadcast = toEveryWindow,
  projects: () => readonly NamedProject[] = () => projectStore().list(),
  chat: ChatCommandDeps = appChatCommands,
  /** `bin/profile-set`, for Allow; the app's (profileSetRunner) when absent. */
  profileSet: () => ProfileSetRunner = () => profileSetRunner(claudeHome(), harnessScriptEnv),
  /** The Masking store whose tables agent.maskingTable answers; the app's one when absent. */
  masking: () => MaskingStore = appMaskingStore,
): HandlerModule {
  const sink = everyClientSink(clients, registry)
  // The link adapter refuses a call, and a link client an event, of a Session in a Project local to
  // this Machine (src/main/link/caller.ts): it learns the Session's folder here.
  setSessionFolders((sessionId) => {
    try {
      return registry().get(sessionId).cwd
    } catch {
      return null
    }
  })
  // And what masks the error of a Linked machine's call, of any domain (worfy-polish ticket 290).
  setErrorMasking((input, error) => errorTextForLinked(registry(), projects(), input, error))
  // The messages of one Session reach it in the order they were sent, though checking the
  // attachments of one takes longer than checking another's.
  const lastSend = new WeakMap<Session, Promise<unknown>>()
  /** The Masking of a Session for the input field of a window of this Machine; refused to anyone else, and to a Session that masks nothing. */
  const inputMasking = (sessionId: string, event: { readonly sender?: unknown }) => {
    if (isRemoteCall(event)) throw new Error(MASKING_STAYS_HERE)
    const masking = registry().get(sessionId).inputMasking()
    if (masking === null) throw new Error('this Session has no Masking')
    return masking
  }
  /** `value` of `session` for the one who asked: masked for a Linked machine (src/main/agent/client-events.ts), as it is for a window. */
  const forCaller = <T>(event: { readonly sender?: unknown }, session: Session, value: T, shape: HistoryShape): T =>
    isRemoteCall(event) ? maskedForLinked(registry(), session, value, shape) : value
  /** What `act` answers; the message of what it throws masked for a Linked machine: it may name a server or quote a question. */
  const refusedForCaller = async <T>(event: { readonly sender?: unknown }, session: Session, act: () => T | Promise<T>): Promise<T> => {
    try {
      return await act()
    } catch (error) {
      if (!isRemoteCall(event)) throw error
      throw new Error(maskedForLinked(registry(), session, error instanceof Error ? error.message : String(error), TEXT_SHAPE), { cause: error })
    }
  }
  /** The actions on MCP servers, for a window on a Linked machine whose wait for one the link gave up (worfy-polish ticket 435). */
  const mcpActions = new FollowedCalls<McpActionAnswer>()
  /** The MCP servers a caller names, as the Session has them: a Linked machine was shown their names masked. */
  const serversOf = async (event: { readonly sender?: unknown }, session: Session, names: readonly string[]): Promise<readonly string[]> =>
    isRemoteCall(event) ? serversFromLinked(registry(), session, names) : names
  const attachAll = async (sessionId: string, sources: Parameters<typeof attach>[0][], { keep = false, holder }: { keep?: boolean; holder?: string | undefined } = {}) => {
    const imagesDir = attachments.imagesDir()
    const target = { ...attachments.target(registry().get(sessionId).cwd), imagesDir }
    // One at a time: a refused file must not hide what the others became.
    const results: AttachResult[] = []
    for (const source of sources) {
      const result = await attach(source, target)
      if (!result.ok || result.attachment.kind !== 'image' || (!keep && holder === undefined)) {
        results.push(result)
        continue
      }
      const { name } = result.attachment
      if (!keep && holder !== undefined) {
        const ref = await keepDraftImage(result.attachment, imagesDir, holder)
        results.push(ref === null ? result : { ...result, ref })
        continue
      }
      // An image to keep (`keep`) is refused when its copy could not be written: nothing could bring it back.
      let failed: unknown = null
      await keepImages([result.attachment], imagesDir, (error) => (failed = error))
      results.push(failed === null ? result : { ok: false as const, name, error: `${name} could not be kept: ${failed instanceof Error ? failed.message : String(failed)}` })
    }
    return { results }
  }
  return [
    defineHandler(agentStart, async ({ cwd, resume }, { event }) => {
      await assertDirectory(cwd)
      // A Linked machine starts Claude Code inside the Projects of this Machine only (src/main/link/caller.ts).
      const folder = insideProjects(event, cwd, projects, 'the folder')
      return { sessionId: registry().start(folder, resume, sink).id }
    }),
    defineHandler(agentSend, ({ sessionId, text, attachments: attached, masking: choice, answerText }, { event }) => {
      const session = registry().get(sessionId)
      if (sideQuestionIn(text) !== null) throw new Error(SIDE_QUESTION_ELSEWHERE)
      // Send as is opens real values of the table, which stay on this Machine: a Linked machine's field has no shield.
      if (choice !== undefined && isRemoteCall(event)) throw new Error(MASKING_STAYS_HERE)
      const masking = choice ?? {}
      /** Sends the message; answers its text as the agent gets it when the caller asked for it. */
      const give = (list: readonly Attachment[]): { text: string } | undefined => {
        if (answerText !== true) {
          session.send(text, list, masking)
          return undefined
        }
        let sent = text
        session.send(text, list, { ...masking, onText: (masked) => (sent = masked) })
        try {
          return { text: forCaller(event, session, sent, TEXT_SHAPE) }
        } catch {
          // Sent already: a text that could not be masked for a Linked machine is left out, and is no failure of the message.
          return undefined
        }
      }
      /** What became of a command, in words; it has been acted on, so a text that could not be masked for a Linked machine is no failure. */
      const shownMessage = (message: string): string => {
        try {
          return forCaller(event, session, message, TEXT_SHAPE)
        } catch {
          return NOT_SHOWN
        }
      }
      // A message with attachments is no command: the files would have nowhere to go.
      const command = attached.length === 0 ? parseChatCommand(text) : null
      if (command !== null) {
        // In turn with the messages around it: the ones before are sent first, the ones after wait for the answer.
        const answered = (lastSend.get(session) ?? Promise.resolve())
          .catch(() => undefined)
          .then(async () => {
            const answer = await startCommand(chat, command, session).catch((error: unknown): ChatCommandAnswer => ({
              kind: 'refused',
              epic: firstEpic(command),
              message: error instanceof Error ? error.message : String(error),
            }))
            // A refusal may quote what a script of the Project wrote (worfy-polish ticket 523).
            if (answer !== null) return { autopilot: { ...answer, message: shownMessage(answer.message) } }
            registry().noteInput(sessionId, 'sent a message')
            return give([])
          })
        lastSend.set(session, answered)
        return answered
      }
      const target = attachments.target(session.cwd)
      const checked = Promise.all(attached.map((each: Attachment) => recheck(each, target)))
      // Its refusal is answered below, once the messages before it are sent; not an unhandled rejection meanwhile.
      void checked.catch(() => undefined)
      const sent = (lastSend.get(session) ?? Promise.resolve())
        .catch(() => undefined)
        .then(async () => {
          let list: Attachment[]
          try {
            list = await checked
            await keepImages(list, attachments.imagesDir())
          } finally {
            // Told when the message reaches the Session, refused or not, not when it is typed: behind a
            // command the message reaches the run that command starts, and that run journals it.
            registry().noteInput(sessionId, 'sent a message')
          }
          return give(list)
        })
      lastSend.set(session, sent)
      return sent
    }),
    defineHandler(agentSideQuestion, ({ sessionId, id, question, masking: choice }, { event }) => {
      const session = registry().get(sessionId)
      // As agent.send: a Linked machine opens no value of the table and chooses no level.
      if (choice !== undefined && isRemoteCall(event)) throw new Error(MASKING_STAYS_HERE)
      const asked = session.askAside(question, choice)
      if ('refused' in asked) return { refused: asked.refused }
      // Under the Session's id of then: it may have changed meanwhile, as for its events.
      void asked.reply.then((reply) => {
        const answer = { sessionId: session.id, id, ...reply }
        sendToClients(clients, agentSideAnswer, answer, () => ({ ...answer, ...maskedForLinked(registry(), session, reply, TEXT_SHAPE) }))
      })
      return { refused: null }
    }),
    defineHandler(agentAttach, ({ sessionId, sources, keep, holder }, { event }) => {
      // A file named by its path is read on this Machine: from a Linked machine, only inside its Projects.
      const checked = sources.map((source) => (source.kind === 'path' ? { ...source, path: insideProjects(event, source.path, projects, 'the file') } : source))
      return attachAll(sessionId, checked, { keep, holder })
    }),
    defineHandler(agentAttachPick, async ({ sessionId, holder }, { event }) => {
      registry().get(sessionId)
      const paths = await attachments.pickFiles(event.sender)
      // One message takes MAX_ATTACHMENTS at most: the files past that are neither read nor copied.
      const { results } = await attachAll(
        sessionId,
        paths.slice(0, MAX_ATTACHMENTS).map((path) => ({ kind: 'path', path })),
        { holder },
      )
      const left = paths.slice(MAX_ATTACHMENTS).map((path) => basename(path))
      return { results: left.length === 0 ? results : [...results, { ok: false as const, name: left.join(', '), error: tooManyAttachments(left) }] }
    }),
    defineHandler(agentDraftImages, async ({ holder, refs }) => {
      await dropDraftImages(attachments.imagesDir(), holder, refs)
      return {}
    }),
    defineHandler(agentCommands, async ({ sessionId }) => ({ commands: await registry().get(sessionId).commands() })),
    // `local`: the link adapter never registers it. The check here keeps the values in, should a client without a
    // window ever reach the handler another way.
    defineHandler(agentMaskingTable, ({ vendor, id }, { event }) => {
      if (isRemoteCall(event)) throw new Error(MASKING_STAYS_HERE)
      return { values: masking().table({ vendor, id }).snapshot().values }
    }),
    // The input field's Masking (worfy-prompt-privacy ticket 06): `local` and checked here, as agent.maskingTable.
    defineHandler(agentMaskingInput, ({ sessionId }, { event }) => {
      const { masker, id } = inputMasking(sessionId, event)
      return { settings: masker.projectSettings(), values: masker.values(id) }
    }),
    defineHandler(agentMaskPaste, ({ sessionId, text, override }, { event }) => {
      const { masker, id } = inputMasking(sessionId, event)
      return { text: masker.paste(text, id, override) }
    }),
    defineHandler(agentMaskPiece, ({ sessionId, value }, { event }) => {
      const { masker, id } = inputMasking(sessionId, event)
      return { placeholder: masker.maskPiece(value, id) }
    }),
    defineHandler(agentMaskAlways, ({ sessionId, placeholder }, { event }) => {
      const { masker, id } = inputMasking(sessionId, event)
      masker.alwaysMask(placeholder, id)
      return {}
    }),
    defineHandler(agentMaskPreview, ({ sessionId, text, masking: choice }, { event }) => {
      const { masker, id } = inputMasking(sessionId, event)
      return { text: masker.preview(text, id, choice) }
    }),
    // The review sheet of a long paste (ticket 07): `local` and checked here, as the field's other channels.
    defineHandler(agentMaskReview, ({ sessionId, text, categories }, { event }) => {
      const { masker, id } = inputMasking(sessionId, event)
      return masker.review(text, id, categories)
    }),
    defineHandler(agentInterrupt, async ({ sessionId, endTasks }) => {
      const session = registry().get(sessionId)
      const tasks = session.backgroundTasks().length
      if (session.interruptible && endTasks !== undefined && tasks > endTasks) throw new Error(tasksWouldEnd(tasks, INTERRUPT_ENDS))
      // Told before the turn ends, as each input is; a press that finds no turn interrupts nothing (worfy-polish ticket 443).
      if (session.interruptible) registry().noteInput(sessionId, 'interrupted the turn')
      return { interrupted: await session.interrupt() }
    }),
    defineHandler(agentMoveToBackground, async ({ sessionId, toolUseId }) => {
      const session = registry().get(sessionId)
      registry().noteInput(sessionId, 'moved a command to the background')
      return { refused: await session.moveToBackground(toolUseId) }
    }),
    // Restart of the hint line of a quiet turn (worfy-stuck-agents ticket 06); the Session refuses what it must.
    defineHandler(agentRestart, ({ sessionId, endTasks }) => {
      const session = registry().get(sessionId)
      registry().noteInput(sessionId, 'restarted the Session')
      return session.restart(endTasks)
    }),
    defineHandler(agentClose, ({ sessionId, endTasks }) => {
      const session = registry().get(sessionId)
      registry().noteInput(sessionId, 'closed the Session')
      // A turn is interrupted first (ticket 18), and background tasks end only when the person says so; closing with the
      // app is not refused.
      const refusal = closeRefusal(session, 'closing it', endTasks) ?? queueRefusal(session)
      if (refusal !== null) throw new Error(refusal)
      session.close()
    }),
    // A Linked machine does not see the Sessions of a Project local to this Machine.
    defineHandler(agentList, (_input, { event }) => registry().list().filter((session) => !isRemoteCall(event) || localProjectOf(session.cwd) === null)),
    defineHandler(agentControls, ({ sessionId }, { event }) => {
      const session = registry().get(sessionId)
      return forCaller(event, session, session.controls(), CONTROLS_SHAPE)
    }),
    defineHandler(agentRequests, ({ sessionId }, { event }) => {
      const session = registry().get(sessionId)
      return { requests: isRemoteCall(event) ? requestsForLinked(registry(), session) : session.openRequests() }
    }),
    // No check of the ids: one names a Session that may run later, and what the client hears passes its own checks.
    defineHandler(agentFollow, ({ sessions, brief }, { event }) => {
      const client = clientOf(event)
      if (client === undefined || !isRemoteCall(event)) throw new Error('a window of this Machine hears every Session')
      followSessions(client, sessions, brief)
      return {}
    }),
    defineHandler(agentConfigure, ({ sessionId, change }) => {
      const session = registry().get(sessionId)
      // A refused change of mode is a person stepping in all the same (ADR-0022).
      registry().noteInput(sessionId, `changed the ${configured(change)}`)
      return session.configure(change)
    }),
    defineHandler(agentModels, async ({ sessionId }) => ({ models: await registry().get(sessionId).models() })),
    defineHandler(agentCapabilities, ({ sessionId }) => registry().get(sessionId).capabilities()),
    defineHandler(agentMcp, async ({ sessionId, pickUp }, { event }) => {
      const session = registry().get(sessionId)
      return forCaller(event, session, { servers: await session.mcp({ pickUp: pickUp === true }) }, MCP_ANSWER_SHAPE)
    }),
    defineHandler(agentMcpAction, async (input, { event }) => {
      const { sessionId, actionId } = input
      const session = registry().get(sessionId)
      // The link lost the answer to the window: the end of the same action, and no second one.
      if ('follow' in input) {
        return refusedForCaller(event, session, async () => {
          const answer = (await mcpActions.follow(input.actionId)) ?? { servers: await session.mcp(), error: MCP_ACTION_UNKNOWN }
          return forCaller(event, session, answer, MCP_ANSWER_SHAPE)
        })
      }
      const { name, action } = input
      // The server's name is the user's own: the journal of an Autopilot run gets the action alone.
      registry().noteInput(sessionId, `asked for ${action} of an MCP server`)
      // Allow writes the Profile's list of the Session's Project through bin/profile-set (worfy-mcp-live ticket 05);
      // the Allows of one Project take turns, whichever of its folders (a worktree) the Session runs in.
      const project = allowQueueKey(session.cwd, projects())
      return refusedForCaller(event, session, async () => {
        const [server = name] = await serversOf(event, session, [name])
        const act = (): Promise<McpActionAnswer> => session.mcpAction(server, action, { allow: (one) => allowMcpServer(profileSet(), session.cwd, one, project) })
        const answer = await (actionId === undefined ? act() : mcpActions.run(actionId, act))
        return forCaller(event, session, answer, MCP_ANSWER_SHAPE)
      })
    }),
    defineHandler(agentMcpAllowAll, async ({ sessionId, names }, { event }) => {
      const session = registry().get(sessionId)
      registry().noteInput(sessionId, `asked for allow of ${names.length === 1 ? 'an MCP server' : `${names.length} MCP servers`}`)
      // Allow all (ticket 09): one write with every name, in the same per-Project queue as Allow.
      const project = allowQueueKey(session.cwd, projects())
      return refusedForCaller(event, session, async () => {
        const answer = await session.mcpAllowAll(await serversOf(event, session, names), { allowAll: (servers) => allowMcpServers(profileSet(), session.cwd, servers, project) })
        return forCaller(event, session, answer, MCP_ANSWER_SHAPE)
      })
    }),
    defineHandler(agentQueueRemove, ({ sessionId, id }) => {
      const session = registry().get(sessionId)
      registry().noteInput(sessionId, 'removed a queued message')
      return { removed: session.removeQueued(id) }
    }),
    defineHandler(agentQueueSend, ({ sessionId }) => {
      const session = registry().get(sessionId)
      registry().noteInput(sessionId, 'pressed Send queued')
      session.sendQueued()
    }),
    defineHandler(agentPermission, ({ sessionId, requestId, decision }) => {
      const session = registry().get(sessionId)
      registry().noteInput(sessionId, 'answered a permission request')
      return { answered: session.answerPermission(requestId, decision) }
    }),
    defineHandler(agentAnswerQuestion, ({ sessionId, requestId, answers, asIs = false }, { event }) => {
      const session = registry().get(sessionId)
      // As agent.send: a Linked machine sends nothing past Masking.
      if (asIs && isRemoteCall(event)) throw new Error(MASKING_STAYS_HERE)
      registry().noteInput(sessionId, answers === null ? 'declined a question' : 'answered a question')
      return refusedForCaller(event, session, () => {
        if (asIs) return { answered: session.answerQuestion(requestId, answers, { masked: true }) }
        if (answers === null || !isRemoteCall(event)) return { answered: session.answerQuestion(requestId, answers) }
        return { answered: session.answerQuestion(requestId, picksFromLinked(registry(), session, requestId, answers), { masked: true }) }
      })
    }),
  ]
}

export default agentHandlers(sharedRegistry) satisfies HandlerModule
