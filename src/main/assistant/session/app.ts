// The Assistant of the running app (worfy-assistant ticket 10): the decision to wake (ticket 06) and the closed list of
// actions (ticket 08) over the app's attention core, wired to the Sessions of the Assistant on Claude Code
// (src/main/vendors/claude/assistant-session.ts), with the memory file and the usage ledger in worfy's data folder.
//
// The Assistant is off until the user turns it on (ADR-0114, decision 10). With it off, nothing of it runs — no
// decision to wake, no closed list, no Session — and nothing is spent. The switch of Settings → Assistant (ticket 15,
// switch.ts) calls startAssistant() when the user turns it on and the stop it answers when they turn it off. The
// conversation (ticket 14) calls appAssistant().userMessage().
//
// Under WORFY_AGENT=fake (the e2e runs) a Session does not start: it is refused and logged, so a test of the app never
// reaches the model. The e2e scenario with the fake agent is tickets 14–16.
import { existsSync } from 'node:fs'
import { app } from 'electron'
import { chatRightsOf, dailyWakeLimitOf } from '../../../shared/assistant/settings'
import { guideLanguage } from '../../../shared/guide/language'
import { appLimits } from '../../agent/limits'
import { publicItemId, wakeItemRecord } from '../../mcp/app-server'
import { appNow } from '../../clock'
import { appSettingsStore } from '../../settings/store'
import { projectStore } from '../../projects/store'
import { dataRoot } from '../../storage/paths'
import { claudeAssistantQuery, type AssistantQueryStarter } from '../../vendors/claude/assistant-session'
import { startClosedList } from '../actions/app'
import { appAssistantUsage } from '../budget/ledger'
import { assistantWakeGate } from '../budget/wake-gate'
import { appDuties } from '../duties/app'
import { assistantMemoryPath, sessionMemoryStore } from '../duties/memory'
import { appJoinedCore, appJoinedItems, appPartnerItems } from '../home/joined-app'
import { followEscalations } from '../home/partner-items'
import type { PowerEvents } from '../schedule/scheduler'
import { startAssistantWake } from '../wake/app'
import { chatStateFile, chatStatePath } from './chat-store'
import { factsReader } from './facts'
import type { ChatFreedomSource } from './freedom'
import { appChatQuestions } from './question'
import { readMemoryView, SessionMemory } from './memory'
import { AssistantSessions, composeAssistant, type Assistant, type AssistantRun } from './runner'

let running: Assistant | null = null
let memory: SessionMemory | undefined
const runListeners = new Set<(run: AssistantRun) => void>()
const compactingListeners = new Set<() => void>()
const chatListeners = new Set<(event: ChatEvent) => void>()
/** Whether a card of the turn waits for Accept: said by the cards once there are any (../calls/app.ts, which imports this file). */
let cardWaits: (turn: string) => boolean = () => false

export function setCardWaits(waits: (turn: string) => boolean): void {
  cardWaits = waits
}

/** Of the Chat: the Assistant can be told something now (`started`), or the user began a new chat. */
export type ChatEvent = 'started' | 'new-chat'

/** Follows the finished runs of the Assistant, a wake's or the user's message's (ticket 14); answers the unsubscribe. */
export function onAssistantRun(listener: (run: AssistantRun) => void): () => void {
  runListeners.add(listener)
  return () => void runListeners.delete(listener)
}

/** Follows the compaction of the Chat, its start and its end (worfy-polish 371); answers the unsubscribe. */
export function onChatCompacting(listener: () => void): () => void {
  compactingListeners.add(listener)
  return () => void compactingListeners.delete(listener)
}

/** Follows the start of the Assistant and each New chat (worfy-polish 557); answers the unsubscribe. */
export function onAssistantChat(listener: (event: ChatEvent) => void): () => void {
  chatListeners.add(listener)
  return () => void chatListeners.delete(listener)
}

/** The Assistant once started; null while it is off. */
export function appAssistant(): Assistant | null {
  return running
}

/** The Assistant's part of the memory file of the running app, written by `worfy-app` (memory_note, memory_forget). */
export function appSessionMemory(): SessionMemory {
  memory ??= new SessionMemory({ store: sessionMemoryStore(assistantMemoryPath(dataRoot())), now: appNow })
  return memory
}

/** The Claude Code of a Session of the app: the SDK's, or a refusal under the fake agent. */
function appStarter(env: NodeJS.ProcessEnv = process.env): AssistantQueryStarter {
  if (env.WORFY_AGENT === 'fake') return () => Promise.reject(new Error('the Session of the Assistant does not start under the fake agent'))
  return claudeAssistantQuery
}

/**
 * What the Chat may do now (worfy-polish ticket 556): by the switch of Settings → Assistant, read at each message, with
 * the folders of this Machine's Projects that are there. Its facts are read by facts-app.ts, loaded with the first one.
 */
function appChatFreedom(): ChatFreedomSource {
  const questions = appChatQuestions()
  return {
    rights: () => chatRightsOf(appSettingsStore().get()),
    freedom: () => ({ asker: questions.asker, directories: projectStore().list().map((project) => project.path).filter((path) => existsSync(path)) }),
    facts: factsReader(
      async () => (await import('./facts-app')).gatherChatFacts(guideLanguage(appSettingsStore().get().guideLanguage, app.getPreferredSystemLanguages())),
      (message, error) => console.warn(message, error),
    ),
    over: () => questions.cancel(),
    waits: (turn) => questions.open().length > 0 || cardWaits(turn),
  }
}

/**
 * Turns the Assistant on: the decision to wake and the closed list over the app (the attention core must run:
 * startAttentionCore), each wake a new Session, the user's messages one that goes on (`power`: Electron's powerMonitor).
 * Answers the stop; null when it runs already or the attention core does not.
 */
export function startAssistant(power: PowerEvents): (() => void) | null {
  if (running !== null) return null
  const file = assistantMemoryPath(dataRoot())
  const ledger = appAssistantUsage()
  const sessions = new AssistantSessions({
    start: appStarter(),
    memory: () => readMemoryView(file, publicItemId),
    ledger,
    chat: {
      store: chatStateFile(chatStatePath(dataRoot())),
      freedom: appChatFreedom(),
      now: appNow,
      limits: () => appLimits().snapshot(),
      mayCompact: () => assistantWakeGate({ limits: appLimits().snapshot(), urgent: false, wakesToday: ledger.automaticWakesToday(), limit: dailyWakeLimitOf(appSettingsStore().get()), now: appNow() }).ok,
      changed: () => {
        for (const listener of [...compactingListeners]) listener()
      },
    },
    itemRecord: wakeItemRecord,
    // Every item of this Machine, and of the other one of the pair while it can be asked, that the user did not put out of
    // sight (worfy-polish 446), read at an automatic wake: the open ones worfy cannot check again go in its first message
    // (worfy-polish 172).
    openItems: () => {
      const core = appJoinedCore()
      return core === null ? [] : appDuties().visible(appJoinedItems(core).filter((item) => !core.away(item.id)))
    },
  })
  const composed = composeAssistant({
    sessions,
    startWake: (onWake) => startAssistantWake(onWake, power),
    startClosedList: (escalate) => startClosedList({ escalate, power }),
    onRun: (run) => {
      for (const listener of [...runListeners]) listener(run)
    },
  })
  if (composed === null) {
    sessions.stop()
    return null
  }
  const told = (event: ChatEvent): void => {
    for (const listener of [...chatListeners]) listener(event)
  }
  const assistant: Assistant = {
    ...composed,
    newChat: () => {
      composed.newChat()
      told('new-chat')
    },
  }
  running = assistant
  told('started')
  const stopEscalations = followEscalations(appPartnerItems(), (itemId) => assistant.escalate(itemId))
  return () => {
    stopEscalations()
    assistant.stop()
    if (running === assistant) running = null
  }
}
