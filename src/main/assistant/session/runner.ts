// The Sessions of the Assistant (worfy-assistant ticket 10; ADR-0114, point 2; spec, the Session of the Assistant): a new
// Session of Claude Code on each automatic wake of the decision to wake (ticket 06), and the one that goes on with the
// messages of the user (chat.ts; worfy-polish ticket 371).
//
// - AssistantSessions: one Session per wake, one at a time — a wake that comes during another starts after it ends. The
//   messages of the user have a lane of their own (lane.ts; worfy-polish ticket 558): one is answered while a wake runs,
//   and a long answer holds no wake. Both write the memory file and the journal of actions, each write whole and at once
//   over what the file holds then (duties/memory.ts, actions/journal.ts).
//   The first message of a wake (wakePrompt, prompt.ts) is main's: why it woke, the items handed over as the short
//   records `worfy-app` lists them by (worfy-polish ticket 164: their text only as outside-text objects, data; the whole
//   item through items_list with ids), the open items worfy cannot check again itself (worfy-polish 172) and the memory
//   file as data within its size (memoryForPrompt). What it answers is told to the Chat too. Each call is noted in the
//   usage ledger (ticket 05): a wake under its id, a message of the user as the conversation. A wake longer than
//   ASSISTANT_SESSION_TIME_LIMIT_MS is closed, an answer to the user after that long without a step. stop() closes what
//   runs and drops what is queued behind it: once the user turned the Assistant off, nothing new runs or spends
//   (ADR-0114, decision 10).
// - composeAssistant: the Assistant of the app — the decision to wake and the closed list of actions (ticket 08) wired
//   to the Sessions. An item the closed list did not help with goes to the decision to wake as urgent; the user's
//   message reaches the Chat through the decision, which counts no wake for it.
import { randomUUID } from 'node:crypto'
import type { LimitsState } from '../../../shared/agent/limits'
import type { AttentionItem } from '../../../shared/assistant/attention'
import type { CallUsage, UsageCallInput } from '../../../shared/assistant/budget'
import { withoutGithubTokens } from '../../../shared/terminal-ai/redact'
import type { AssistantQuery, AssistantQueryStarter } from '../../vendors/claude/assistant-session'
import type { WakeLoop, WakeLoopOptions } from '../wake/loop'
import type { AssistantWake, WakeEnd, WakeReason, WakeStuck } from '../wake/planner'
import { AssistantChat, type MessageFollower } from './chat'
import type { ChatNews, ChatStore } from './chat-store'
import type { ChatFreedomSource } from './freedom'
import { SessionLane, type Played } from './lane'
import type { MemoryView } from './memory'
import { wakePrompt } from './prompt'
import { troubleOf, type Trouble } from './trouble'

export type { AssistantQuery, AssistantQueryStarter, AssistantSessionSpec } from '../../vendors/claude/assistant-session'

/** How one Session of the Assistant ended. */
export interface AssistantRun {
  sessionId: string
  /** Null for a message of the user that never had its turn: no wake was made for it. */
  wakeId: string | null
  reason: WakeReason
  /**
   * `answered`: a result came; `no-answer`: Claude Code ended without one; `failed`: it did not start or broke;
   * `timed-out`: closed at its time limit, an answer to the user for its silence; `stopped`: the Assistant was stopped
   * before or while it ran; `interrupted`: the user stopped this answer, or took the message back before it began.
   */
  outcome: 'answered' | 'no-answer' | 'failed' | 'timed-out' | 'stopped' | 'interrupted'
  /** The final text of the Session; null without one. */
  text: string | null
  /** Why there is no answer, where worfy can tell; absent or null when it cannot. */
  trouble?: Trouble | null
  /** A tool ran for the user's message: what it did stays, also without an answer. */
  acted?: boolean
  /** What the user is to be told of it once: Sessions break one after another (wake/planner.ts). */
  stuck?: WakeStuck | null
}

export interface AssistantSessionsOptions {
  start: AssistantQueryStarter
  /** The memory file as a new Session reads it, read at each wake. */
  memory: () => MemoryView
  ledger: { noteCall(call: UsageCallInput): void; noteWake(id: string, urgent: boolean): void }
  /** An item's short record as `worfy-app` lists it, by the id it knows the item by (wakeItemRecord). */
  itemRecord: (item: AttentionItem) => { id: string }
  /**
   * Every item of the attention core, read at each automatic wake: the open ones worfy cannot check again itself go in
   * its first message (worfy-polish 172). None when absent.
   */
  openItems?: () => readonly AttentionItem[]
  /** The conversation with the user (chat.ts). */
  chat: {
    store: ChatStore
    /** Whether its compaction, an automatic call, may go now: the Limits and the daily limit (assistantWakeGate). */
    mayCompact: () => boolean
    /** The Limits as worfy knows them: when they reset, if a refusal does not say. */
    limits: () => LimitsState
    now: () => number
    /** Its compaction began or ended. */
    changed?: () => void
    /** What it may do (freedom.ts); absent: only worfy's own data, as a wake. */
    freedom?: ChatFreedomSource
  }
  /** A new Session's id; a random UUID by default. */
  newId?: () => string
  /** How long one wake may run before it is closed; ASSISTANT_SESSION_TIME_LIMIT_MS by default. */
  timeLimitMs?: number
  log?: (message: string, error?: unknown) => void
}

/**
 * The longest one wake of the Assistant may run before it is closed. A Session reads, proposes and answers in a
 * minute or two; action_run autopilot-start may wait up to 10 minutes for the user's dialog (chat-confirm.ts), and the
 * limit leaves room for that one wait and the work around it. Past it the Session is stuck, and the wakes queued
 * behind it wait. Decided without the owner (ticket 10, result section).
 */
export const ASSISTANT_SESSION_TIME_LIMIT_MS = 15 * 60_000

/** How long an answer to the user may go without a step before it is closed; how long it works is no limit (worfy-polish ticket 558). */
export const CHAT_SILENCE_MS = 15 * 60_000

const NO_USAGE: CallUsage = { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 }

/** How a Claude Code that gave its `result`, or none, ends the run of a wake or of a message. */
function outcomeOf({ end, result }: Played): AssistantRun['outcome'] {
  switch (end) {
    case 'result':
      return result === null || result.event.isError ? 'no-answer' : 'answered'
    case 'no-result':
      return 'no-answer'
    case 'timed-out':
    case 'stopped':
      return end
    case 'dropped':
      return 'interrupted'
    default:
      return 'failed'
  }
}

export class AssistantSessions {
  /** The lane of the wakes, and the one of the messages of the user with the compaction of their conversation. */
  private readonly wakes: SessionLane
  private readonly messages: SessionLane
  private readonly chat: AssistantChat
  private readonly newId: () => string
  private readonly log: (message: string, error?: unknown) => void
  private readonly timeLimitMs: number

  constructor(private readonly options: AssistantSessionsOptions) {
    this.log = options.log ?? ((text, error) => console.warn(text, error))
    this.newId = options.newId ?? randomUUID
    this.timeLimitMs = options.timeLimitMs ?? ASSISTANT_SESSION_TIME_LIMIT_MS
    this.wakes = new SessionLane(this.log)
    this.messages = new SessionLane(this.log)
    this.chat = new AssistantChat({
      lane: this.messages,
      start: options.start,
      store: options.chat.store,
      memory: options.memory,
      itemRecord: options.itemRecord,
      ledger: options.ledger,
      freedom: options.chat.freedom,
      mayCompact: options.chat.mayCompact,
      newId: this.newId,
      now: options.chat.now,
      silenceMs: CHAT_SILENCE_MS,
      changed: options.chat.changed ?? (() => undefined),
      log: this.log,
    })
  }

  /** Starts a new Session for `wake` once the one before it ended. */
  wake(wake: AssistantWake): Promise<AssistantRun> {
    return this.wakes.run(() => this.run(wake))
  }

  /**
   * The user's message `text`: their conversation goes on with it once the message before it ended, with the wake `take`
   * makes then (AssistantChat.message). `follow` hears of what becomes of it, and may stop it.
   */
  async message(take: () => AssistantWake | null, text: string, follow?: MessageFollower): Promise<AssistantRun> {
    const { sessionId, wakeId, played, began, acted } = await this.chat.message(take, text, follow)
    const run = { sessionId, wakeId, reason: 'user' as const }
    if (played === null) return { ...run, outcome: !this.messages.stopped && follow?.signal?.aborted === true ? 'interrupted' : 'stopped', text: null }
    const { limits, now } = this.options.chat
    const answer = played.result?.event.text ?? null
    // The Chat may run gh (worfy-polish ticket 556): a token of GitHub it reads does not go on into the window and its file.
    return { ...run, outcome: outcomeOf(played), text: answer === null ? null : withoutGithubTokens(answer), trouble: troubleOf(played, began, limits(), now()), acted }
  }

  /** The user's next message starts a new conversation. */
  newChat(): void {
    this.chat.newChat()
  }

  /** The user's conversation learns of `news` with its next message. */
  tell(news: ChatNews): void {
    this.chat.tell(news)
  }

  /** Whether the user's conversation is being compacted: their message waits for its end. */
  get compacting(): boolean {
    return this.chat.compacting
  }

  /** Closes the wake and the answer that run; the wakes and messages queued behind them, and any after, start nothing and end `stopped`. */
  stop(): void {
    this.chat.stop()
    this.messages.stop()
    this.wakes.stop()
  }

  private async run(wake: AssistantWake): Promise<AssistantRun> {
    const sessionId = this.newId()
    const ended = (outcome: AssistantRun['outcome'], text: string | null = null): AssistantRun => ({ sessionId, wakeId: wake.id, reason: wake.reason, outcome, text })
    if (this.wakes.stopped) return ended('stopped')
    let [written, began] = [false, false]
    const start = (): Promise<AssistantQuery> => {
      const prompt = wakePrompt(wake, this.options.memory(), this.options.itemRecord, this.options.openItems?.() ?? [])
      written = true
      return this.options.start({ sessionId, wakeId: wake.id }, prompt)
    }
    const played = await this.wakes.play(start, {
      label: `the Session of wake ${wake.id}`,
      timeLimitMs: this.timeLimitMs,
      onMessage: (message) => {
        if (message.type === 'system' && message.subtype === 'init') began = true
      },
    })
    if (played.end !== 'not-started') this.note(wake, played)
    const { limits, now } = this.options.chat
    // A first message that could not be put together may have broken on an item; a start that never ends has not.
    const trouble = !written ? null : played.end === 'timed-out' && !began ? ({ kind: 'not-started' } as const) : troubleOf(played, began, limits(), now())
    const run = { ...ended(outcomeOf(played), played.result?.event.text ?? null), ...(trouble === null ? {} : { trouble }) }
    // Before the run is told of: the next message of the user carries it.
    if (run.outcome === 'answered' && run.text !== null && run.text.trim() !== '' && wake.reason !== 'user') this.chat.tell({ at: this.options.chat.now(), reason: wake.reason, text: run.text })
    return run
  }

  /** Notes the call of a wake; one that gave no result to read the usage from is noted as unknown, zero. */
  private note(wake: AssistantWake, { model, result }: Played): void {
    try {
      this.options.ledger.noteCall({ kind: 'wake', source: null, wakeId: wake.id, model, usage: result?.event.usage ?? NO_USAGE, costUsd: result?.event.costUsd ?? 0 })
    } catch (error) {
      this.log(`[assistant] the usage ledger could not note the Session of wake ${wake.id}`, error)
    }
  }
}

/** The Assistant of the app, started (composeAssistant). */
export interface Assistant {
  /** The user wrote to the Assistant (ticket 14): their conversation goes on; null once stopped. `follow` (chat.ts) hears of it and may stop it. */
  userMessage(text: string, follow?: MessageFollower): Promise<AssistantRun> | null
  /** The user's next message starts a new conversation (worfy-polish 371). */
  newChat(): void
  /** What the Assistant said in the chat outside the user's conversation, told to it with the next message. */
  tell(news: ChatNews): void
  /** Whether the user's conversation is being compacted now. */
  compacting(): boolean
  /** The closed list of the other Machine of the pair did not help with item `itemId`: the model wakes at once. */
  escalate(itemId: string): void
  stop(): void
}

export interface AssistantParts {
  sessions: Pick<AssistantSessions, 'wake' | 'message' | 'stop' | 'newChat' | 'tell' | 'compacting'>
  /** Starts the decision to wake with what each wake does (startAssistantWake); null while the attention core is not running. */
  startWake(onWake: WakeLoopOptions['onWake']): WakeLoop | null
  /** Starts the closed list of actions with its escalation (startClosedList); answers its stop, null when it did not start. */
  startClosedList(escalate: (itemId: string) => void): (() => void) | null
  /** Told of each finished run, a wake's or the user's message's (worfy-assistant ticket 14: the section shows the text). */
  onRun?(run: AssistantRun): void
}

/** What the decision to wake learns of a run. An error of Claude Code is not quoted: it may hold anything. */
function endOf({ outcome, trouble = null }: AssistantRun): WakeEnd {
  if (outcome === 'answered') return { answered: true }
  const cause = outcome === 'stopped' || outcome === 'interrupted' ? 'worfy' : trouble !== null ? 'outside' : 'item'
  return { answered: false, why: trouble === null ? outcome : `${outcome}, ${trouble.kind}`, cause, until: trouble?.kind === 'limits' ? trouble.until : null }
}

/** The decision to wake and the closed list wired to the Sessions; null (and nothing left running) when the decision cannot start. */
export function composeAssistant(parts: AssistantParts): Assistant | null {
  let loop: WakeLoop | null = null
  type Ended = Parameters<WakeLoopOptions['onWake']>[1]
  // Whom to tell how the wake of a message of the user ended: handed over while the decision makes that wake.
  let userWakeEnded: Ended | null = null
  const follow = (run: Promise<AssistantRun>, ended: Ended): void => {
    run
      .then(
        (done) => parts.onRun?.({ ...done, stuck: ended(endOf(done)) ?? null }),
        () => void ended({ answered: false, why: 'its run broke', cause: 'item', until: null }),
      )
      .catch((error: unknown) => console.warn('[assistant] the text of a run was not passed on', error))
  }
  const stopList = parts.startClosedList((itemId) => void loop?.escalate(itemId))
  loop = parts.startWake((wake, ended) => {
    if (wake.reason === 'user') userWakeEnded = ended
    else follow(parts.sessions.wake(wake), ended)
  })
  if (loop === null) {
    stopList?.()
    return null
  }
  const running = loop
  let stopped = false
  return {
    userMessage: (text, follower) => {
      if (stopped) return null
      let ended: Ended = () => null
      // At its turn, not now: the items that wait go with the message or with a wake, whichever comes first.
      const take = (): AssistantWake | null => {
        const wake = running.userMessage()
        ended = userWakeEnded ?? ended
        userWakeEnded = null
        return wake
      }
      const run = parts.sessions.message(take, text, follower)
      follow(run, (end) => ended(end))
      return run
    },
    newChat: () => parts.sessions.newChat(),
    tell: (news) => parts.sessions.tell(news),
    compacting: () => parts.sessions.compacting,
    escalate: (itemId) => void running.escalate(itemId),
    stop: () => {
      stopped = true
      running.stop()
      stopList?.()
      parts.sessions.stop()
    },
  }
}
