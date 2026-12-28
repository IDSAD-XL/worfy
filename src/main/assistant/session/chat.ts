// The Chat with the Assistant: one Session of Claude Code that goes on (worfy-polish ticket 371; ADR-0114, the Amendment
// of 2026-12-24). The automatic wakes stay Sessions of their own (runner.ts); both run in one lane (lane.ts).
//
// - A message of the person resumes the conversation, after a restart of worfy too: its Session is in chat.json
//   (chat-store.ts). New chat lets it go; a message already sent stays with the conversation it was written in.
// - A message goes to the model once. Claude Code says `init` when it takes a message; only when it ended by itself
//   without one may the same message go again. A transcript that is not there (RESUME_TARGET_GONE) starts a new Session at
//   once. Any other end says nothing of the conversation, which is still on the disk: it is resumed once more, and only
//   when that ends so too a new Session takes the message. Cut by a stop or the time limit, which all of these share, or
//   broken after `init`, it is sent nowhere again: the person sees that no answer came.
// - The conversation is told as data what it did not see: the messages of the wakes and what changed in the memory file
//   (prompt.ts). They count as told once the model answered with them; an entry of the memory left out for the size of the
//   message comes with the next one.
// - What it may do is asked before each message (freedom.ts; worfy-polish ticket 556): everything, with what worfy knows of
//   this Machine and its Projects, or worfy's own data alone. The conversation is the same one either way.
// - The compaction: once in a pause, CHAT_COMPACT_AFTER_MS after the last message of the person, while Claude Code's
//   prompt cache of an hour still holds the conversation, and only for one that grew by CHAT_COMPACT_MIN_TOKENS. worfy
//   looks by the clock, a minute at most at a time, so a Mac that slept past the hour, or a worfy started after it,
//   compacts nothing; the Limits and the daily limit hold it as they hold an automatic wake, and it counts as one.
//   Whatever becomes of it, the conversation stays: Claude Code writes the summary to the transcript at its end.
// - The cost: Claude Code reports running totals of the conversation, so each call is noted at the rise since the last
//   (src/main/agent/turn-cost.ts); a turn cut without a result is counted with the next one.
import type { CallUsage, UsageCallInput } from '../../../shared/assistant/budget'
import { costSinceLast } from '../../agent/turn-cost'
import type { AssistantQueryStarter } from '../../vendors/claude/assistant-session'
import type { AssistantWake } from '../wake/planner'
import type { ChatConversation, ChatNews, ChatState, ChatStore } from './chat-store'
import { chatWorkStarted } from './chat-work'
import { chatMay, type ChatFreedomSource, type ChatMay } from './freedom'
import { isRecord, type Played, type SdkRecord, type SessionLane } from './lane'
import { memoryChanges, memoryKnown, type MemoryView } from './memory'
import { chatPrompt, COMPACT_PROMPT, type ChatPromptInput } from './prompt'
import { ENDED_BY_ITSELF, startupReasonOf } from './trouble'

const MINUTE = 60_000

/**
 * How long Claude Code's prompt cache keeps the conversation after a request: one hour on a Claude subscription within
 * its limits, for the Agent SDK as for the terminal (promptCacheTtl of the SDK's types;
 * https://code.claude.com/docs/en/prompt-caching). It is five minutes on extra usage or an API key; the compaction then
 * reads the conversation at full price, once, and the next message is still the cheaper one.
 */
export const CHAT_CACHE_MS = 60 * MINUTE
/** When the conversation is compacted after the last message of the person: shortly before its cache runs out. */
export const CHAT_COMPACT_AFTER_MS = 55 * MINUTE
/**
 * The smallest conversation worth a compaction, in tokens over its base; an estimate from the price list. The base is the
 * system prompt, the tools, the skills and the first message: no compaction makes it less. Measured on 2026-12-28 it is
 * about 66 000 for a full Chat with the MCP servers and skills of a user, and about 25 000 for the narrow one, so the whole
 * context says nothing of the conversation. After the hour the next message writes the whole context to the cache again, at
 * twice the input price. The compaction reads it at a tenth of that price and writes a summary of some 3 000 tokens at five
 * times it, which the next message then writes in place of the conversation. The two are even near 12 000 tokens of
 * conversation over the base of the narrow Chat, near 15 000 over that of the full one. Below 25 000 the person would lose
 * details of the conversation for next to nothing.
 */
export const CHAT_COMPACT_MIN_TOKENS = 25_000
/** The base of a conversation an older worfy began, which kept none: that of the narrow Chat, the only one it had. */
const OLDER_BASE_TOKENS = 25_000
/** How long one compaction may run before it is closed: a message of the person waits for it. */
export const CHAT_COMPACT_TIME_LIMIT_MS = 5 * MINUTE
/** The longest worfy waits between two looks at the clock while a compaction is due. */
const LOOK_MS = MINUTE
/** How long the Claude Code of the Chat may take to end after its answer: the next one reads the transcript it wrote. */
export const CHAT_EXIT_MS = 5_000
/** The most messages of wakes kept for the conversation; older ones are counted, not told. */
export const CHAT_NEWS_MAX = 20

/** Why Claude Code ended before `init` when it has no transcript to resume (SDKStartupFailureReason of the SDK). */
const RESUME_TARGET_GONE = 'resume_target_not_found'

const NO_USAGE: CallUsage = { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 }

export interface AssistantChatOptions {
  lane: SessionLane
  start: AssistantQueryStarter
  store: ChatStore
  memory: () => MemoryView
  itemRecord: ChatPromptInput['itemRecord']
  ledger: { noteCall(call: UsageCallInput): void; noteWake(id: string, urgent: boolean): void }
  /** What the Chat may do (freedom.ts); absent: only worfy's own data. */
  freedom?: ChatFreedomSource | undefined
  /** Whether an automatic call may go now: the Limits and the daily limit (assistantWakeGate). */
  mayCompact: () => boolean
  newId: () => string
  now: () => number
  /** The time limit of one answer, every start of Claude Code for it included. */
  timeLimitMs: number
  /** A compaction began or ended. */
  changed: () => void
  log: (message: string, error?: unknown) => void
}

/** How a message of the person ended. */
export interface ChatAnswer {
  sessionId: string
  /** The Claude Code it ended with; null: the lane was stopped before it began. */
  played: Played | null
  /** Whether that one took the message (`init`). */
  began: boolean
  /** Whether it called a tool: what that did stays, also when no answer came. */
  acted: boolean
}

/**
 * Told once a new Session took the person's message; `lost`: the conversation before it could not go on. With `doesMore` it is
 * no new one, but the first message of a conversation from before the Chat could do everything (freedom.ts).
 */
export type NewSessionListener = (start: { lost: boolean; doesMore?: true }) => void

/** The conversation a message was written in: New chat puts another in its place, and messages under way keep theirs. */
interface Talk {
  conversation: ChatConversation | null
}

/** One Claude Code with the person's message. */
type Turn = ChatAnswer & { played: Played }

const isGone = ({ played }: Turn): boolean => startupReasonOf(played) === RESUME_TARGET_GONE

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)

/**
 * The running total of the tokens of the conversation, over every model it used; null when the result names none. Zeros
 * alone name none either: kept as the total, they would have the next answer cost the whole conversation again.
 */
function totalTokens(raw: SdkRecord): CallUsage | null {
  const models = isRecord(raw.modelUsage) ? Object.values(raw.modelUsage).filter(isRecord) : []
  if (models.length === 0) return null
  const sum = (key: string): number => models.reduce((all, model) => all + count(model[key]), 0)
  const total = { inputTokens: sum('inputTokens'), outputTokens: sum('outputTokens'), cacheCreationInputTokens: sum('cacheCreationInputTokens'), cacheReadInputTokens: sum('cacheReadInputTokens') }
  return Object.values(total).some((tokens) => tokens > 0) ? total : null
}

const tokensSince = (last: CallUsage, total: CallUsage): CallUsage => ({
  inputTokens: costSinceLast(last.inputTokens, total.inputTokens),
  outputTokens: costSinceLast(last.outputTokens, total.outputTokens),
  cacheCreationInputTokens: costSinceLast(last.cacheCreationInputTokens, total.cacheCreationInputTokens),
  cacheReadInputTokens: costSinceLast(last.cacheReadInputTokens, total.cacheReadInputTokens),
})

/** The tokens in the context after a message of the main agent, and how many of them its call was sent; null for any other message. */
function contextOf(message: SdkRecord): { tokens: number; sent: number } | null {
  if (message.type !== 'assistant' || typeof message.parent_tool_use_id === 'string' || !isRecord(message.message) || !isRecord(message.message.usage)) return null
  const usage = message.message.usage
  const sent = count(usage.input_tokens) + count(usage.cache_creation_input_tokens) + count(usage.cache_read_input_tokens)
  const tokens = sent + count(usage.output_tokens)
  return tokens === 0 ? null : { tokens, sent }
}

/** The tokens of the conversation itself: its context without the base. None while the base is not measured. */
const conversationTokens = ({ contextTokens, baseTokens = OLDER_BASE_TOKENS }: ChatConversation): number => (baseTokens === null ? 0 : Math.max(0, contextTokens - baseTokens))

/** Whether `message` calls a tool: the model's, or one of its agents'. */
const callsTool = (message: SdkRecord): boolean => message.type === 'assistant' && isRecord(message.message) && Array.isArray(message.message.content) && message.message.content.some((block) => isRecord(block) && block.type === 'tool_use')

/** The tokens a compaction left, when `message` says one was made; null for any other message. */
function compactedTo(message: SdkRecord): number | null {
  if (message.type !== 'system' || message.subtype !== 'compact_boundary') return null
  return isRecord(message.compact_metadata) ? count(message.compact_metadata.post_tokens) : 0
}

export class AssistantChat {
  private state: ChatState
  private talk: Talk
  /** The messages of the person under way or waiting. */
  private messages = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private compaction: AbortController | null = null
  private stopped = false

  constructor(private readonly options: AssistantChatOptions) {
    this.state = options.store.read()
    this.talk = { conversation: this.state.conversation }
    this.arm()
  }

  /** Whether the conversation is being compacted now: a message of the person waits for its end. */
  get compacting(): boolean {
    return this.compaction !== null
  }

  /** The person's message: the conversation it is written in goes on with it once what runs in the lane ended. */
  message(wake: AssistantWake, text: string, onNew?: NewSessionListener): Promise<ChatAnswer> {
    const talk = this.talk
    this.messages += 1
    const over = chatWorkStarted()
    return this.options.lane.run(async () => {
      try {
        return await this.answer(talk, wake, text, onNew)
      } finally {
        this.messages -= 1
        over()
        this.arm()
      }
    })
  }

  /** The next message starts a new Session. What wakes said and the conversation was not told goes to the new one. */
  newChat(): void {
    this.compaction?.abort()
    this.talk = { conversation: null }
    this.save()
    this.arm()
  }

  /** Something the Assistant said in the chat outside this conversation: told with the next message of the person. */
  tell(news: ChatNews): void {
    const all = [...this.state.news, news]
    const over = Math.max(0, all.length - CHAT_NEWS_MAX)
    this.state = { ...this.state, news: all.slice(over), newsLeftOut: this.state.newsLeftOut + over }
    this.save()
  }

  /** Nothing starts any more, and nothing is written: another start of the Assistant may hold the file by then. */
  stop(): void {
    this.stopped = true
    clearTimeout(this.timer)
  }

  private save(): void {
    if (this.stopped) return
    this.state = { ...this.state, conversation: this.talk.conversation }
    try {
      this.options.store.write(this.state)
    } catch (error) {
      this.options.log('[assistant] the state of the chat was not kept', error)
    }
  }

  /** Changes the conversation of `talk`; the file follows while it is still the one of the chat. */
  private change(talk: Talk, change: Partial<ChatConversation>): void {
    if (talk.conversation === null) return
    talk.conversation = { ...talk.conversation, ...change }
    if (talk === this.talk) this.save()
  }

  private async answer(talk: Talk, wake: AssistantWake, text: string, onNew: NewSessionListener | undefined): Promise<ChatAnswer> {
    if (this.options.lane.stopped) return { sessionId: talk.conversation?.sessionId ?? this.options.newId(), played: null, began: false, acted: false }
    const resumed = talk.conversation !== null
    const until = this.options.now() + this.options.timeLimitMs
    const turn = (start: ChatPromptInput['start']): Promise<Turn> => this.turn(talk, wake, text, start, until, onNew)
    let last = await turn(resumed ? null : 'new')
    if (resumed && this.untaken(last) && !isGone(last)) {
      this.options.log(`[assistant] Claude Code did not take the message (${startupReasonOf(last.played) ?? last.played.end}): the conversation is resumed once more`)
      last = await turn(null)
    }
    // A Claude Code worfy could not start says nothing of the conversation: it stays for the next message.
    if (resumed && this.untaken(last) && last.played.end !== 'not-started') {
      this.options.log('[assistant] the conversation of the chat could not be continued: a new Session starts')
      last = await turn('lost')
    }
    if (last.played.end !== 'not-started') this.note(talk, last, { kind: 'conversation', wakeId: null })
    return last
  }

  /** Whether Claude Code ended by itself before it took the message, so the message may go again. */
  private untaken({ began, played }: Turn): boolean {
    return !began && ENDED_BY_ITSELF.has(played.end)
  }

  /** One Claude Code with the person's message: `start` says a new Session's, null the conversation's own. */
  private async turn(talk: Talk, wake: AssistantWake, text: string, start: ChatPromptInput['start'], until: number, onNew: NewSessionListener | undefined): Promise<Turn> {
    const { options } = this
    const before = start === null ? talk.conversation : null
    const sessionId = before?.sessionId ?? options.newId()
    const { news, newsLeftOut } = this.state
    let began = false
    let acted = false
    let told = false
    let compacted = false
    let known: Record<string, string> = {}
    let may: ChatMay | null = null
    /** Set while the next call shows the base of the conversation: how much of what it is sent is no base. */
    let said: number | null = before === null || before.baseTokens === null ? 0 : null
    const tookIt = (): void => {
      if (told) return
      told = true
      // Those that came during the answer stay for the next message.
      if (talk === this.talk) this.state = { ...this.state, news: this.state.news.filter((each) => !news.includes(each)), newsLeftOut: this.state.newsLeftOut - newsLeftOut }
      this.change(talk, { memory: compacted ? null : known, ...(may === null ? {} : { facts: compacted ? null : may.facts }) })
    }
    const played = await options.lane.play(
      async () => {
        may = options.freedom === undefined ? null : await chatMay(options.freedom, before)
        const memory = options.memory()
        const told = before?.memory ?? null
        const changes = told === null ? null : memoryChanges(memory, told)
        known = memoryKnown(memory, told, changes === null ? memory : changes.changed)
        const prompt = chatPrompt({ wake, itemRecord: options.itemRecord, message: text, news, newsLeftOut, memory: changes === null ? { whole: memory } : { changes }, start, worfy: may?.lines ?? [] })
        return options.start({ sessionId, wakeId: wake.id, chat: start === null ? 'resume' : 'new', ...(may?.freedom === undefined ? {} : { freedom: may.freedom }) }, prompt)
      },
      {
        label: 'the Session of the chat',
        // What is left of it; a clock set back does not make it longer.
        timeLimitMs: Math.min(options.timeLimitMs, Math.max(0, until - options.now())),
        exitMs: CHAT_EXIT_MS,
        onMessage: (message) => {
          if (message.type === 'system' && message.subtype === 'init' && !began) {
            began = true
            const id = typeof message.session_id === 'string' ? message.session_id : sessionId
            // With other rights it has other tools and skills, so another base.
            if (before !== null && may !== null && may.rights !== (before.rights ?? 'own-data')) said = conversationTokens(before)
            talk.conversation = { ...(before ?? { spent: { costUsd: 0, usage: NO_USAGE }, contextTokens: 0, baseTokens: null, memory: null }), sessionId: id, lastMessageAt: wake.at, compacted: false, ...(may === null ? {} : { rights: may.rights }) }
            if (talk === this.talk) this.save()
            if (start !== null) onNew?.({ lost: start === 'lost' })
            else if (before?.rights === undefined && may?.rights === 'everything') onNew?.({ lost: false, doesMore: true })
          }
          acted ||= callsTool(message)
          const left = compactedTo(message)
          if (left !== null) {
            // Claude Code compacted a full context by itself: the memory it was told is a summary's words now.
            compacted = true
            said = 0
            this.change(talk, { contextTokens: left, baseTokens: null, memory: null, facts: null })
          }
          const context = contextOf(message)
          if (context === null) return
          this.change(talk, { contextTokens: context.tokens, ...(said === null ? {} : { baseTokens: Math.max(0, context.sent - said) }) })
          said = null
          tookIt()
        },
      },
    )
    options.freedom?.over()
    return { sessionId: talk.conversation?.sessionId ?? sessionId, began, acted, played }
  }

  /** Notes a call of the conversation at what it cost since the last one. */
  private note(talk: Talk, { played, began }: { played: Played; began: boolean }, call: Pick<UsageCallInput, 'kind' | 'wakeId'>): void {
    let usage = NO_USAGE
    let costUsd = 0
    const spent = began ? talk.conversation?.spent : undefined
    if (played.result !== null) {
      const { event, raw } = played.result
      const total = totalTokens(raw)
      usage = total === null ? event.usage : tokensSince(spent?.usage ?? NO_USAGE, total)
      costUsd = costSinceLast(spent?.costUsd, event.costUsd)
      // A result that names no totals (a refused start) leaves the last ones.
      if (spent !== undefined && (total !== null || event.costUsd > 0)) this.change(talk, { spent: { costUsd: event.costUsd > 0 ? event.costUsd : spent.costUsd, usage: total ?? spent.usage } })
    }
    try {
      this.options.ledger.noteCall({ ...call, source: null, model: played.model, usage, costUsd })
    } catch (error) {
      this.options.log('[assistant] the usage ledger could not note a call of the chat', error)
    }
  }

  /** Whether the compaction of this pause may go by the conversation and the clock: `wait` ms to the next look, or null for never. */
  private due(): { now: true } | { now: false; wait: number | null } {
    const { conversation } = this.talk
    if (this.stopped || conversation === null || conversation.compacted || conversationTokens(conversation) < CHAT_COMPACT_MIN_TOKENS) return { now: false, wait: null }
    const pause = this.options.now() - conversation.lastMessageAt
    if (pause >= CHAT_CACHE_MS) return { now: false, wait: null }
    // A message of the person is a new pause; the Limits may let go within the hour.
    if (pause >= CHAT_COMPACT_AFTER_MS) return this.messages === 0 && this.options.mayCompact() ? { now: true } : { now: false, wait: LOOK_MS }
    return { now: false, wait: Math.min(CHAT_COMPACT_AFTER_MS - pause, LOOK_MS) }
  }

  /** Looks at the clock again once the compaction may be due. */
  private arm(): void {
    clearTimeout(this.timer)
    const due = this.due()
    if (!due.now && due.wait === null) return
    this.timer = setTimeout(() => this.look(), due.now ? 0 : (due.wait ?? 0))
    this.timer.unref?.()
  }

  private look(): void {
    if (!this.due().now) return this.arm()
    void this.options.lane
      .run(() => this.compact())
      .catch((error: unknown) => this.options.log('[assistant] the compaction of the chat broke', error))
      .finally(() => this.arm())
  }

  /** The one compaction of this pause; asked again here, as what ran in the lane before it took its time. */
  private async compact(): Promise<void> {
    const { options, talk } = this
    const { conversation } = talk
    if (conversation === null || !this.due().now) return
    const wakeId = `chat-compact-${options.newId()}`
    // Kept before it starts: a worfy that ends during it does not begin another.
    this.change(talk, { compacted: true })
    options.ledger.noteWake(wakeId, false)
    const compaction = new AbortController()
    this.compaction = compaction
    options.changed()
    let done = false
    let began = false
    try {
      // The options of the messages before it: with others it would not find their prompt cache.
      const freedom = conversation.rights === 'everything' && options.freedom?.rights() === 'everything' ? { freedom: options.freedom.freedom() } : {}
      const played = await options.lane.play(() => options.start({ sessionId: conversation.sessionId, wakeId, chat: 'resume', ...freedom }, COMPACT_PROMPT), {
        label: 'the compaction of the chat',
        timeLimitMs: CHAT_COMPACT_TIME_LIMIT_MS,
        exitMs: CHAT_EXIT_MS,
        signal: compaction.signal,
        onMessage: (message) => {
          if (message.type === 'system') began = true
          const left = compactedTo(message)
          if (left === null) return
          done = true
          // The summary is a part of the next base: another compaction would not make it less.
          this.change(talk, { contextTokens: left, baseTokens: null, memory: null, facts: null })
        },
      })
      if (played.end !== 'not-started') this.note(talk, { played, began }, { kind: 'wake', wakeId })
      if (!done && played.end !== 'dropped') options.log(`[assistant] the chat was not compacted (${played.result?.event.text ?? played.end}); it goes on as it is`)
    } finally {
      this.compaction = null
      options.changed()
    }
  }
}
