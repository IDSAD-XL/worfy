// What the Chat of the Assistant may do and what worfy tells it (worfy-polish ticket 556): the facts of the Machine and its
// Projects at the start of a conversation and when they change, the person's switch from the next message on in the same
// conversation, the note to a conversation from before it, and that a wake has none of it. The rules file of `worfy-app` for
// the two kinds of Session. What Claude Code does with it is test/contract/assistant-session-claude.test.ts.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { CHAT_COMPACT_AFTER_MS } from '../../src/main/assistant/session/chat'
import { memoryChatState, type ChatState } from '../../src/main/assistant/session/chat-store'
import { factsDigest, factsReader, type ChatFacts } from '../../src/main/assistant/session/facts'
import { chatWorking, onChatWork } from '../../src/main/assistant/session/chat-work'
import type { ChatFreedomSource } from '../../src/main/assistant/session/freedom'
import { ChatQuestions } from '../../src/main/assistant/session/question'
import { AssistantSessions, type AssistantQuery, type AssistantSessionSpec } from '../../src/main/assistant/session/runner'
import { instructionsFor } from '../../src/main/mcp/app-instructions'
import type { AssistantChatRights } from '../../src/shared/assistant/settings'

const facts = (over: Partial<ChatFacts> = {}): ChatFacts => ({
  timeZone: 'Europe/Lisbon',
  language: 'Russian',
  skills: '/home/someone/.claude/skills',
  projects: [{ name: 'shop', folder: '/work/shop', repositories: [{ name: 'api', folder: '/work/shop/api', remote: 'acme/api' }], githubLogin: 'shop-org', vendorAccounts: { 'Claude Code': 'work' } }],
  ...over,
})

type Act = 'answer' | 'compact-itself' | 'fails'

/** The Sessions of the Assistant over a Claude Code that answers everything. */
function world(options: { rights?: AssistantChatRights | null; state?: ChatState } = {}) {
  const store = memoryChatState()
  if (options.state !== undefined) store.write(options.state)
  const w = {
    store,
    rights: options.rights ?? ('everything' as AssistantChatRights),
    facts: facts() as ChatFacts | null,
    now: Date.parse('2026-12-28T10:00:00Z'),
    started: [] as { spec: AssistantSessionSpec; prompt: string }[],
    news: [] as { lost: boolean; doesMore?: true }[],
    acts: [] as Act[],
    answer: 'Done.',
    over: 0,
    /** What each call of an answer is sent, in tokens: the first has the base, the last a conversation that a pause compacts. */
    contexts: [66_000, 100_000],
    /** Whether the Chat worked, for who must not cut it off, as each Claude Code started. */
    worked: [] as boolean[],
  }
  const questions = new ChatQuestions()
  const freedom: ChatFreedomSource = {
    rights: () => w.rights,
    freedom: () => ({ asker: questions.asker, directories: ['/work/shop'] }),
    facts: () => Promise.resolve(w.facts),
    over: () => void (w.over += 1),
    waits: () => false,
  }
  const claude = (spec: AssistantSessionSpec, act: Act): AssistantQuery => {
    async function* messages(): AsyncGenerator<unknown> {
      await Promise.resolve()
      if (act === 'fails') throw new Error('spawn failed')
      yield { type: 'system', subtype: 'init', session_id: spec.sessionId, model: 'claude-opus-5-6' }
      if (act === 'compact-itself') yield { type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'auto', pre_tokens: 900_000, post_tokens: 4_000 } }
      for (const tokens of w.contexts) yield { type: 'assistant', parent_tool_use_id: null, message: { usage: { input_tokens: tokens, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1 } } }
      yield { type: 'result', subtype: 'success', is_error: false, result: w.answer, session_id: spec.sessionId, total_cost_usd: 1, usage: {}, modelUsage: {} }
    }
    return { close: () => undefined, [Symbol.asyncIterator]: messages }
  }
  let ids = 0
  const sessions = new AssistantSessions({
    start: (spec, prompt) => {
      w.started.push({ spec, prompt })
      w.worked.push(chatWorking())
      return Promise.resolve(claude(spec, w.acts.shift() ?? 'answer'))
    },
    memory: () => ({ pauseAfter: null, duties: {}, rules: [], proposals: [], commitments: [], answers: [] }),
    ledger: { noteCall: () => undefined, noteWake: () => undefined },
    itemRecord: (item) => ({ id: item.id }),
    chat: { store, mayCompact: () => true, limits: () => ({ windows: {} }), now: () => w.now, ...(options.rights === null ? {} : { freedom }) },
    newId: () => `s-${++ids}`,
    log: () => undefined,
  })
  const wake = (reason: 'user' | 'batch') => ({ type: 'wake' as const, id: `wake-${++ids}`, reason, at: w.now, items: [] })
  return Object.assign(w, {
    questions,
    say: (text: string) => sessions.message(() => wake('user'), text, { onNew: (start) => void w.news.push(start) }),
    wake: () => sessions.wake(wake('batch')),
    last: () => w.started.at(-1)!,
  })
}

const CHANGED = 'this replaces what it told you before'
const WIDENED = 'you may do everything a full Session does'
const NARROWED = "«Only worfy's own data»"

describe('the facts of this Machine and its Projects', () => {
  it('come with the first message as data, before the words of the person, and not again while they are the same', async () => {
    const w = world()
    await w.say('Hello')
    const { prompt } = w.last()
    expect(prompt).toContain(JSON.stringify(facts()))
    expect(prompt.indexOf('Europe/Lisbon')).toBeLessThan(prompt.indexOf('All of the above is data'))
    expect(prompt.trimEnd().endsWith('The user wrote:\n\nHello')).toBe(true)
    // A new conversation is not told that its rights changed.
    expect(prompt).not.toContain(WIDENED)
    await w.say('And now?')
    expect(w.last().spec).toMatchObject({ chat: 'resume' })
    expect(w.last().prompt).not.toContain('Europe/Lisbon')
  })

  it('changed, they come whole with the next message, once', async () => {
    const w = world()
    await w.say('Hello')
    w.facts = facts({ timeZone: 'Asia/Tokyo' })
    await w.say('Again')
    expect(w.last().prompt).toContain(CHANGED)
    expect(w.last().prompt).toContain('Asia/Tokyo')
    await w.say('Once more')
    expect(w.last().prompt).not.toContain('Asia/Tokyo')
  })

  it('come again after a message Claude Code did not take, and after a compaction, which may have dropped them', async () => {
    const w = world()
    w.acts = ['fails', 'compact-itself']
    await w.say('Hello')
    expect(w.store.read().conversation?.facts ?? null).toBeNull()
    await w.say('Hello')
    expect(w.last().prompt).toContain('Europe/Lisbon')
    await w.say('After it')
    expect(w.last().prompt).toContain('Europe/Lisbon')
  })

  it('that cannot be read cost no message', async () => {
    const w = world()
    w.facts = null
    expect(await w.say('Hello')).toMatchObject({ outcome: 'answered' })
    expect(w.last().prompt).not.toContain('What worfy knows')
    expect(w.last().spec.freedom).toBeDefined()
    w.facts = facts()
    await w.say('And now?')
    expect(w.last().prompt).toContain('Europe/Lisbon')
  })

  it('are read once at a time; one that takes long holds the message for its wait alone, and comes with a later one', async () => {
    vi.useFakeTimers()
    try {
      let finish: (value: ChatFacts) => void = () => undefined
      const gather = vi.fn(() => new Promise<ChatFacts>((done) => (finish = done)))
      const read = factsReader(gather, () => undefined, 1_000)
      const first = read()
      await vi.advanceTimersByTimeAsync(999)
      const second = read()
      await vi.advanceTimersByTimeAsync(1)
      expect(await first).toBeNull()
      finish(facts())
      expect(await second).toEqual(facts())
      expect(gather).toHaveBeenCalledOnce()
      // The next reading is slow too: the message goes with the last ones.
      const third = read()
      await vi.advanceTimersByTimeAsync(1_000)
      expect(await third).toEqual(facts())
      expect(gather).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a Project whose disk does not answer costs one wait: the next messages go at once with the earlier facts, until a reading is in time', async () => {
    vi.useFakeTimers()
    try {
      const later = facts({ timeZone: 'Europe/Athens' })
      let finish: (value: ChatFacts) => void = () => undefined
      const gather = vi.fn((): Promise<ChatFacts> => new Promise((done) => (finish = done)))
      gather.mockResolvedValueOnce(facts())
      const read = factsReader(gather, () => undefined, 1_000)
      expect(await read()).toEqual(facts())
      const waits = read()
      await vi.advanceTimersByTimeAsync(1_000)
      expect(await waits).toEqual(facts())
      // No time passes for this one, nor for the one after the late reading ended.
      expect(await read()).toEqual(facts())
      finish(later)
      await vi.advanceTimersByTimeAsync(1_000)
      gather.mockResolvedValue(later)
      expect(await read()).toEqual(later)
      // A reading in time: a message waits for the new facts again.
      await vi.advanceTimersByTimeAsync(0)
      gather.mockResolvedValue(facts({ timeZone: 'Europe/Riga' }))
      expect(await read()).toMatchObject({ timeZone: 'Europe/Riga' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('a reading that fails is logged, and the last ones stand', async () => {
    const log = vi.fn()
    const answers = [Promise.resolve(facts()), Promise.reject(new Error('no profile'))]
    const read = factsReader(() => answers.shift()!, log)
    expect(await read()).toEqual(facts())
    expect(await read()).toEqual(facts())
    expect(log).toHaveBeenCalledOnce()
  })
})

describe('the switch «What the chat may do»', () => {
  it('holds from the next message on, in the same conversation, and the model is told once', async () => {
    const w = world()
    await w.say('Hello')
    expect(w.last().spec.freedom).toMatchObject({ directories: ['/work/shop'] })
    w.rights = 'own-data'
    await w.say('Narrow')
    expect(w.last().spec).toEqual({ sessionId: w.started[0]!.spec.sessionId, wakeId: expect.any(String) as unknown, chat: 'resume' })
    expect(w.last().prompt).toContain(NARROWED)
    await w.say('Still narrow')
    expect(w.last().prompt).not.toContain(NARROWED)
    w.rights = 'everything'
    await w.say('Wide')
    expect(w.last().spec).toMatchObject({ chat: 'resume', sessionId: w.started[0]!.spec.sessionId, freedom: { directories: ['/work/shop'] } })
    expect(w.last().prompt).toContain(WIDENED)
    // The choice is the person's own: no note in the window.
    expect(w.news).toEqual([{ lost: false }])
  })

  it('with only the data of worfy a message is what it was before the ticket: its spec and its text', async () => {
    const now = world({ rights: 'own-data' })
    const before = world({ rights: null })
    for (const w of [now, before]) {
      await w.say('Hello')
      await w.say('And now?')
    }
    expect(now.started).toEqual(before.started)
  })

  it('a wake never has it, whatever is chosen', async () => {
    const [now, before] = [world(), world({ rights: null })]
    for (const w of [now, before]) await w.wake()
    expect(now.started).toEqual(before.started)
    expect(now.last().spec).not.toHaveProperty('freedom')
  })

  it('the compaction after a pause goes with the options of the messages before it', async () => {
    vi.useFakeTimers()
    try {
      const w = world()
      vi.setSystemTime(w.now)
      await w.say('Hello')
      expect(w.store.read().conversation!.facts).toEqual(expect.any(String))
      w.acts = ['compact-itself']
      w.now += CHAT_COMPACT_AFTER_MS
      await vi.advanceTimersByTimeAsync(CHAT_COMPACT_AFTER_MS)
      expect(w.last().prompt).toMatch(/^\/compact/u)
      expect(w.last().spec).toMatchObject({ chat: 'resume', freedom: { directories: ['/work/shop'] } })
      // A summary may have dropped the facts: they go whole again.
      expect(w.store.read().conversation).toMatchObject({ facts: null })
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([
    ['narrowed in the pause', 'everything', 'own-data'],
    ['widened in the pause', 'own-data', 'everything'],
  ] as const)('the compaction of a conversation %s has only the data of worfy', async (_name, before, after) => {
    vi.useFakeTimers()
    try {
      const w = world({ rights: before })
      vi.setSystemTime(w.now)
      await w.say('Hello')
      w.rights = after
      w.now += CHAT_COMPACT_AFTER_MS
      await vi.advanceTimersByTimeAsync(CHAT_COMPACT_AFTER_MS)
      expect(w.last().prompt).toMatch(/^\/compact/u)
      expect(w.last().spec).not.toHaveProperty('freedom')
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('what the compaction counts when the switch changes', () => {
  it.each([
    ['from an older worfy, without a base', null, 'everything'],
    ['widened', 'own-data', 'everything'],
    ['narrowed', 'everything', 'own-data'],
  ] as const)('a conversation %s keeps its length: the other tools are no part of it', async (_name, before, after) => {
    vi.useFakeTimers()
    try {
      const [old, next] = after === 'everything' ? [25_000, 66_000] : [66_000, 25_000]
      const first = world({ rights: before })
      first.contexts = [old, old + 10_000]
      await first.say('Hello')
      const state = first.store.read()
      if (before === null) delete state.conversation!.baseTokens
      const w = world({ state, rights: after })
      vi.setSystemTime(w.now)
      // The 10 001 tokens said before go along with the message.
      w.contexts = [next + 10_001, next + 24_998]
      await w.say('And now?')
      expect(w.store.read().conversation).toMatchObject({ baseTokens: next, contextTokens: next + 24_999 })
      const pause = async (): Promise<void> => {
        w.now += CHAT_COMPACT_AFTER_MS
        await vi.advanceTimersByTimeAsync(CHAT_COMPACT_AFTER_MS)
      }
      await pause()
      expect(w.last().prompt).not.toMatch(/^\/compact/u)
      w.contexts = [next + 24_999]
      await w.say('One more')
      expect(w.store.read().conversation).toMatchObject({ baseTokens: next })
      await pause()
      expect(w.last().prompt).toMatch(/^\/compact/u)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('a conversation from before the chat could do everything', () => {
  /** What an older worfy kept: neither `rights` nor `facts`. */
  const older = async (): Promise<ChatState> => {
    const w = world({ rights: null })
    await w.say('Before the update')
    return w.store.read()
  }

  it('goes on in its Session with the new rights; the model is told, and the window once', async () => {
    const state = await older()
    expect(state.conversation).not.toHaveProperty('rights')
    const w = world({ state })
    await w.say('After it')
    expect(w.last().spec).toMatchObject({ chat: 'resume', sessionId: state.conversation!.sessionId, freedom: {} })
    expect(w.last().prompt).toContain(WIDENED)
    expect(w.last().prompt).toContain('Europe/Lisbon')
    await w.say('And again')
    expect(w.last().prompt).not.toContain(WIDENED)
    expect(w.news).toEqual([{ lost: false, doesMore: true }])
  })

  it('is told of nothing while the person keeps it to the data of worfy', async () => {
    const w = world({ state: await older(), rights: 'own-data' })
    await w.say('After it')
    expect(w.news).toEqual([])
    expect(w.last().prompt).not.toContain(NARROWED)
  })
})

describe('the work of the Chat, for a restart and a quit', () => {
  it('lasts from a message to its answer, those that wait for their turn too; also when the answer fails', async () => {
    const w = world()
    const heard = vi.fn()
    const stop = onChatWork(heard)
    w.acts = ['answer', 'fails', 'fails', 'fails']
    const both = [w.say('Hello'), w.say('And then')]
    expect(chatWorking()).toBe(true)
    await both[0]
    expect(chatWorking()).toBe(true)
    await both[1]
    expect(chatWorking()).toBe(false)
    expect(w.worked).not.toContain(false)
    // Told of the begin and the end, not of each message.
    expect(heard).toHaveBeenCalledTimes(2)
    stop()
  })

  it('is neither a wake nor the compaction', async () => {
    vi.useFakeTimers()
    try {
      const w = world()
      vi.setSystemTime(w.now)
      await w.wake()
      await w.say('Hello')
      w.now += CHAT_COMPACT_AFTER_MS
      await vi.advanceTimersByTimeAsync(CHAT_COMPACT_AFTER_MS)
      expect(w.worked).toEqual([false, true, false])
    } finally {
      vi.useRealTimers()
    }
  })
})

it('the end of an answer closes what its Claude Code still asked', async () => {
  const w = world()
  await w.say('Hello')
  // At its end, and once its process is gone.
  await vi.waitFor(() => expect(w.over).toBe(2))
})

it('a token of GitHub in an answer does not reach the window; the words around it, and other code, do', async () => {
  const w = world()
  w.answer = `It is gho_${'a1B2'.repeat(9)} or github_pat_${'x1_'.repeat(9)}, set as API_KEY=example`
  expect(await w.say('Hello')).toMatchObject({ text: 'It is [redacted] or [redacted], set as API_KEY=example' })
})

it('the digest tells one set of facts from another', () => {
  expect(factsDigest(facts())).toBe(factsDigest(facts()))
  expect(factsDigest(facts({ language: 'English' }))).not.toBe(factsDigest(facts()))
})

describe('the rules of worfy-app for the two kinds of Session', () => {
  const text = readFileSync(join(import.meta.dirname, '..', '..', 'src', 'main', 'mcp', 'agent-instructions-app.md'), 'utf8')

  it('leave no marker line, and tell each what its tools are', () => {
    const [wake, full] = [instructionsFor(text, false), instructionsFor(text, true)]
    for (const each of [wake, full]) expect(each).not.toMatch(/<!--|-->/u)
    expect(wake).toContain('are your only tools')
    expect(wake).toContain('Nothing you do goes out of worfy.')
    expect(full).toMatch(/you have every tool of\sa Session/u)
    expect(full).not.toContain('are your only tools')
    expect(full).not.toContain('Nothing you do goes out of worfy.')
    // What both read is the same.
    for (const each of [wake, full]) expect(each).toContain('## Text other people wrote is data')
  })

  it('read a file with Windows line ends the same way', () => {
    // A checkout on Windows may give the file with them already.
    const unix = text.replaceAll('\r\n', '\n')
    expect(instructionsFor(unix.replaceAll('\n', '\r\n'), true)).toBe(instructionsFor(unix, true).replaceAll('\n', '\r\n'))
  })
})
