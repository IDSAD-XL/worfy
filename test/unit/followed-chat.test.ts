// The chat of one Session as a phone keeps it (worfy-mobile ticket 25, src/shared/chat/followed-chat.ts): the reads of the
// transcript file and the events heard since `agent.follow`, in any order the steps of that call allow
// (src/shared/ipc/agent.ts). Whatever was missed, and whatever came twice, the rows are those of the whole conversation.
import { describe, expect, it } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import { foldTranscript, type TranscriptItem } from '../../src/shared/chat/fold'
import { chatEvents, chatFollowed, chatHeard, chatRead, EMPTY_CHAT, type FollowedChat } from '../../src/shared/chat/followed-chat'
import type { Keep } from '../../src/shared/chat/session-log'

const KEEP: Keep = { events: 5000, steps: 100, lists: 20, allSteps: Infinity, ended: false }

const prompt = (text: string): AgentEvent => ({ type: 'prompt', text })
const typed = (text: string): AgentEvent => ({ type: 'notice', kind: 'user', text })
const text = (messageId: string, words: string): AgentEvent => ({ type: 'text', text: words, messageId, parentToolUseId: null, synthetic: false })
const delta = (words: string): AgentEvent => ({ type: 'delta', kind: 'text', text: words, parentToolUseId: null })
const call = (id: string): AgentEvent => ({ type: 'tool_use', id, name: 'Read', input: { file_path: `src/${id}.ts` }, parentToolUseId: null })
const answer = (id: string): AgentEvent => ({ type: 'tool_result', toolUseId: id, content: 'ok', isError: false, parentToolUseId: null })
const result: AgentEvent = { type: 'result', subtype: 'success', isError: false, result: '', durationMs: 1000, numTurns: 1, costUsd: null } as unknown as AgentEvent
const note = 'Set model to Opus'
const noticed: AgentEvent = { type: 'notice', kind: 'local_command', text: note }

const hear = (chat: FollowedChat, events: readonly AgentEvent[]): FollowedChat => events.reduce((each, event, index) => chatHeard(each, { ...event, at: 1000 + index }, KEEP), chat)

function itemsOf(chat: FollowedChat): TranscriptItem[] {
  const { events, first } = chatEvents(chat)
  return foldTranscript(events, new Set(), first)
}

/** The rows of a chat as a person reads them: the person's words, the agent's, and each call. */
function rows(chat: FollowedChat, ends = false): string[] {
  return itemsOf(chat).flatMap((item) => {
    if (item.kind === 'prompt') return [`> ${item.text}`]
    if (item.kind === 'text') return [item.streaming ? `${item.text}...` : item.text]
    if (item.kind === 'tools') return item.calls.map((each) => `${each.id}${each.result === null ? ' runs' : ''}`)
    if (item.kind === 'notice') return [item.text]
    if (item.kind === 'result' && ends) return ['(end)']
    return []
  })
}

/** One conversation: what the stream says of each step, and what the file holds of it (null: nothing). */
const TALK: readonly { live: AgentEvent; file: AgentEvent | null }[] = [
  ...[prompt('look at it')].map((live) => ({ live, file: typed('look at it') })),
  ...[text('m1', 'I read two files.'), call('t1'), answer('t1'), call('t2'), answer('t2'), text('m1', 'Both are fine.')].map((event) => ({ live: event, file: event })),
  { live: result, file: null },
  { live: prompt('continue'), file: typed('continue') },
  ...[text('m2', 'Done.')].map((event) => ({ live: event, file: event })),
  { live: result, file: null },
  { live: prompt('continue'), file: typed('continue') },
  ...[call('t3'), answer('t3'), text('m3', 'Done.')].map((event) => ({ live: event, file: event })),
  { live: result, file: null },
]
const live = (from: number, to: number = TALK.length): AgentEvent[] => TALK.slice(from, to).map((each) => each.live)
const file = (from: number, to: number = TALK.length): AgentEvent[] => TALK.slice(from, to).flatMap((each) => (each.file === null ? [] : [each.file]))
const WHOLE = ['> look at it', 'I read two files.', 't1', 't2', 'Both are fine.', '> continue', 'Done.', '> continue', 't3', 'Done.']

/** Whether the rows of `chat` are some of the whole conversation in its order, none twice. */
function inOrder(chat: FollowedChat): boolean {
  let at = 0
  return rows(chat).every((row) => {
    at = WHOLE.indexOf(row.replace(/ runs$/, ''), at) + 1
    return at > 0
  })
}

describe('a chat read from its file and heard live', () => {
  it('keeps the count and the order of the rows when the history comes again live, with a renamed Session in the middle', () => {
    const opened = chatRead(chatFollowed(EMPTY_CHAT), file(0, 7), 'end', KEEP)
    const before = rows(opened)
    const again = hear(opened, [...file(1, 4), { type: 'renamed', from: 'pending-1' }, ...file(4, 7)])
    expect(rows(again)).toEqual(before)
    expect(rows(hear(again, live(7)))).toEqual(WHOLE)
  })

  it('shows the whole conversation once, wherever the chat was opened and however late the file is written', () => {
    for (let follow = 0; follow <= TALK.length; follow += 1) {
      for (let written = 0; written <= TALK.length; written += 1) {
        for (let heard = Math.max(follow, written); heard <= TALK.length; heard += 1) {
          // What was written when the first read came, and the rest of it with the second one.
          let chat = hear(chatFollowed(EMPTY_CHAT), live(follow, heard))
          chat = chatRead(chat, file(0, written), 'end', KEEP)
          chat = chatRead(chat, file(written, heard), 'cursor', KEEP)
          chat = hear(chat, live(heard))
          expect(rows(chat), `followed at ${follow}, written ${written}, heard ${heard}`).toEqual(WHOLE)
        }
      }
    }
  })

  it('loses nothing and repeats nothing when the connection was lost and came back', () => {
    for (let lost = 1; lost <= TALK.length; lost += 1) {
      for (let back = lost; back <= TALK.length; back += 1) {
        for (let written = 0; written <= back; written += 1) {
          for (const from of [0, Math.min(3, lost - 1)]) {
            if (written > 0 && written < from) continue
            let chat = hear(chatRead(chatFollowed(EMPTY_CHAT), file(0, 1), 'end', KEEP), live(1, lost))
            chat = chatFollowed(chat)
            chat = hear(chat, live(back, back + 2))
            const where = `lost at ${lost}, back at ${back}, written ${written}, read from ${from}`
            chat = chatRead(chat, file(from, Math.max(from, written)), 'end', KEEP)
            expect(inOrder(chat), where).toBe(true)
            chat = chatRead(chat, file(Math.max(from, written), back), 'cursor', KEEP)
            expect(inOrder(chat), where).toBe(true)
            chat = hear(chat, live(back + 2))
            expect(rows(chat), where).toEqual(WHOLE)
            // Another connection, and the end of the file again: the same rows.
            expect(rows(chatRead(chatFollowed(chat), file(from), 'end', KEEP)), where).toEqual(WHOLE)
          }
        }
      }
    }
  })

  it('takes a second lost connection before any read, and reads the hole once it can', () => {
    let chat = hear(chatRead(chatFollowed(EMPTY_CHAT), file(0, 2), 'end', KEEP), live(2, 4))
    chat = hear(chatFollowed(chat), live(5, 6))
    chat = hear(chatFollowed(chat), live(8, 10))
    expect(rows(chatRead(chat, file(0, 10), 'end', KEEP))).toEqual(WHOLE.slice(0, 7))
  })

  it('leaves the old conversation when another one began in the Session, as its new file does', () => {
    const old = hear(chatRead(chatFollowed(EMPTY_CHAT), file(0, 2), 'end', KEEP), live(2, 8))
    const cleared = hear(old, [prompt('go on'), { type: 'renamed', from: 'sdk-1', newConversation: true }, call('t9')])
    expect(rows(cleared)).toEqual([...WHOLE.slice(0, 5), '> go on', 't9 runs'])
    expect(rows(chatRead(cleared, [typed('go on'), text('m9', 'New.'), call('t9')], 'end', KEEP))).toEqual(['> go on', 'New.', 't9 runs'])
  })

  it('puts what was missed of a turn before the end of that turn', () => {
    // The connection was away for the answer of t2 and the last words; the end of the turn came live.
    const chat = hear(chatFollowed(hear(chatFollowed(EMPTY_CHAT), live(0, 5))), live(7, 8))
    expect(rows(chatRead(chat, file(0, 7), 'end', KEEP), true)).toEqual([...WHOLE.slice(0, 5), '(end)'])
    // The next message was heard too, and the connection was lost again before the file was read.
    const later = chatFollowed(hear(chat, live(8, 9)))
    expect(rows(chatRead(later, file(0, 9), 'end', KEEP), true)).toEqual([...WHOLE.slice(0, 5), '(end)', '> continue'])
  })

  it('takes an event that comes twice once, and answers of calls the file has in another order', () => {
    const heard = [prompt('look at it'), call('t1'), call('t2'), answer('t2'), answer('t1')]
    const chat = chatFollowed(hear(chatFollowed(EMPTY_CHAT), [...heard, call('t2'), answer('t1')]))
    const read = chatRead(chat, [typed('look at it'), call('t1'), call('t2'), answer('t1'), answer('t2'), text('m1', 'Both.')], 'end', KEEP)
    expect(chatEvents(read).events.map((each) => ('toolUseId' in each ? `answer ${String(each.toolUseId)}` : 'id' in each ? each.id : each.type))).toEqual(['notice', 't1', 't2', 'answer t2', 'answer t1', 'text'])
  })

  it('finds a message in the file though a Subagent went to work before it', () => {
    const agent = { type: 'tool_use', id: 's1', name: 'Agent', input: {}, parentToolUseId: 'agent-1' } satisfies AgentEvent
    const chat = hear(chatFollowed(EMPTY_CHAT), [agent, prompt('go on')])
    expect(rows(chatRead(chat, [typed('look at it'), text('m1', 'One.'), typed('go on')], 'end', KEEP))).toEqual(['> look at it', 'One.', '> go on'])
  })

  it('starts from what the file has when more was missed than the read brings', () => {
    const chat = hear(chatFollowed(hear(chatRead(chatFollowed(EMPTY_CHAT), file(0, 2), 'end', KEEP), live(2, 4))), live(11, 13))
    expect(rows(chatRead(chat, file(8, 13), 'end', KEEP))).toEqual(['> continue', 'Done.', '> continue', 't3 runs'])
  })

  it('says a message once that the file keeps at a later place than the stream', () => {
    // Sent while t1 ran: heard at once, written after the answer the agent was waiting for.
    const heard = [prompt('look at it'), call('t1'), prompt('and the tests'), answer('t1'), text('m1', 'Both.')]
    const written = [typed('look at it'), call('t1'), answer('t1'), typed('and the tests'), text('m1', 'Both.')]
    const once = ['> look at it', 't1', '> and the tests', 'Both.']
    const chat = chatRead(hear(chatFollowed(EMPTY_CHAT), heard), written, 'end', KEEP)
    expect(rows(chat)).toEqual(once)
    expect(rows(chatRead(chatFollowed(chat), written, 'end', KEEP))).toEqual(once)
  })

  it('shows any conversation once over three connections, with the same words sent again and messages sent during a turn', () => {
    for (let seed = 1; seed <= 600; seed += 1) {
      let state = seed * 7919
      const upTo = (most: number): number => ((state = (state * 1103515245 + 12345) & 0x7fffffff) / 0x80000000) * most
      const some = (most: number): number => Math.floor(upTo(most))
      // What the stream says, and what the file holds with the count of events after which it was written.
      const said: AgentEvent[] = []
      const written: { after: number; event: AgentEvent }[] = []
      const write = (event: AgentEvent): number => written.push({ after: said.length, event })
      for (let turn = 0, step = 0; turn < 4; turn += 1) {
        const words = ['go', 'yes', 'go on'][some(3)] as string
        said.push(prompt(words))
        write(typed(words))
        for (let left = 1 + some(4); left > 0; left -= 1, step += 1) {
          if (some(2) === 0) {
            said.push(text(`m${turn}`, `words ${step}`))
            write(text(`m${turn}`, `words ${step}`))
            continue
          }
          said.push(call(`t${step}`))
          write(call(`t${step}`))
          const during = some(5) === 0 ? (['go', 'yes'][some(2)] as string) : null
          if (during !== null) said.push(prompt(during))
          said.push(answer(`t${step}`))
          write(answer(`t${step}`))
          if (during !== null) write(typed(during))
        }
        said.push(result)
      }
      const inFile = (from: number, to: number): AgentEvent[] => written.filter(({ after }) => after > from && after <= to).map(({ event }) => event)

      let at = some(said.length)
      let read = 0
      let chat = EMPTY_CHAT
      const hearSome = (count: number): void => {
        chat = hear(chat, said.slice(at, at + count))
        at = Math.min(said.length, at + count)
      }
      for (let connection = 0; connection < 3; connection += 1) {
        const from = connection === 0 ? 0 : some(Math.max(1, at - 5))
        if (connection > 0) at = Math.min(said.length, at + some(5))
        chat = chatFollowed(chat)
        read = Math.max(from, at - some(3))
        hearSome(some(3))
        chat = chatRead(chat, inFile(from, read), 'end', KEEP)
        hearSome(some(3))
        chat = chatRead(chat, inFile(read, at), 'cursor', KEEP)
        read = at
        hearSome(some(8))
      }
      hearSome(said.length)
      chat = chatRead(chat, inFile(read, at), 'cursor', KEEP)
      expect(rows(chat), `seed ${seed}`).toEqual(rows(hear(EMPTY_CHAT, said)))
    }
  })

  it('takes a notice that was missed, and shows one that was heard once', () => {
    const written = [typed('look at it'), text('m1', 'One.'), noticed, text('m2', 'Two.')]
    const missed = chatFollowed(hear(chatFollowed(EMPTY_CHAT), [prompt('look at it'), text('m1', 'One.')]))
    const heard = chatFollowed(hear(missed, [noticed]))
    for (const chat of [missed, heard]) expect(rows(chatRead(chat, written, 'end', KEEP))).toEqual(['> look at it', 'One.', note, 'Two.'])
    // One was missed, and one like it heard after: two.
    const again = hear(missed, [noticed])
    expect(rows(chatRead(again, [...written, noticed], 'end', KEEP))).toEqual(['> look at it', 'One.', note, 'Two.', note])
    // Nothing was missed of what the agent said: the stream had its reason not to tell this one there.
    const all = hear(chatFollowed(EMPTY_CHAT), [prompt('look at it'), text('m1', 'One.'), text('m2', 'Two.')])
    expect(rows(chatRead(all, written, 'end', KEEP))).toEqual(['> look at it', 'One.', 'Two.'])
  })
})

describe('the text being written', () => {
  it('goes with a new follow, which brings it from its beginning', () => {
    const chat = hear(chatFollowed(EMPTY_CHAT), [prompt('look at it'), delta('I read ')])
    expect(rows(chat)).toEqual(['> look at it', 'I read ...'])
    const again = chatFollowed(chat)
    expect(rows(again)).toEqual(['> look at it'])
    expect(rows(hear(again, [delta('I read two '), delta('files.')]))).toEqual(['> look at it', 'I read two files....'])
  })

  it('keeps a whole block and what an ended turn left', () => {
    const chat = hear(chatFollowed(EMPTY_CHAT), [prompt('look at it'), delta('I read'), text('m1', 'I read.'), delta('Then I'), result])
    expect(rows(chatFollowed(chat))).toEqual(['> look at it', 'I read.', 'Then I'])
  })

  it('goes when its block, read from the file already, comes live', () => {
    let chat = hear(chatFollowed(EMPTY_CHAT), [prompt('look at it'), delta('I read')])
    chat = chatRead(chat, [typed('look at it'), text('m1', 'I read.')], 'end', KEEP)
    expect(rows(hear(chat, [text('m1', 'I read.')]))).toEqual(['> look at it', 'I read.'])
  })

  it('goes from the steps of a Subagent too', () => {
    const step = (event: object): AgentEvent => ({ ...event, parentToolUseId: 'agent-1' }) as AgentEvent
    const chat = chatFollowed(hear(chatFollowed(EMPTY_CHAT), [step(call('s1')), step(delta('half a '))]))
    expect(chat.log.steps?.['agent-1']?.map((each) => each.type)).toEqual(['tool_use'])
  })
})

describe('what a chat holds besides its rows', () => {
  it('holds a request once that both the stream and agent.requests bring, after a new connection too', () => {
    const request = { type: 'permission_request', requestId: 'r1', toolName: 'Bash', input: {} } as unknown as AgentEvent
    const chat = hear(chatFollowed(hear(chatFollowed(EMPTY_CHAT), [request, request])), [request])
    expect(chat.log.events.filter((each) => each.type === 'permission_request')).toHaveLength(1)
  })

  it('keeps the key of a row while the turns before it are read, and while the oldest events go', () => {
    const keyOf = (chat: FollowedChat): string | undefined => itemsOf(chat).find((item) => item.kind === 'text' && item.text === 'Done.')?.key
    const chat = hear(chatFollowed(EMPTY_CHAT), live(8, 10))
    const key = keyOf(chat)
    expect(key).toBeDefined()
    expect(keyOf(chatRead(chat, file(0, 10), 'end', KEEP))).toBe(key)
    const few = { ...KEEP, events: 3 }
    const later = chatHeard(chatHeard(chat, { ...(live(10, 11)[0] as AgentEvent), at: 1 }, few), { ...(live(11, 12)[0] as AgentEvent), at: 2 }, few)
    expect(later.log.events).toHaveLength(3)
    expect(keyOf(later)).toBe(key)
    // The file still holds what the log let go.
    expect(rows(chatRead(later, file(4, 12), 'end', KEEP))).toEqual(['t2', 'Both are fine.', '> continue', 'Done.', '> continue'])
  })
})
