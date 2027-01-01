// The chat of one Session as a phone keeps it (worfy-mobile ticket 25, src/shared/chat/followed-chat.ts): the reads of the
// transcript file and the events heard since `agent.follow`, in any order the steps of that call allow
// (src/shared/ipc/agent.ts). Whatever was missed, and whatever came twice, the rows are those of the whole conversation.
import { describe, expect, it } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import { foldTranscript, type TranscriptItem } from '../../src/shared/chat/fold'
import { chatEvents, chatFollowed, chatFromFile, chatHeard, chatRead, EMPTY_CHAT, type FollowedChat } from '../../src/shared/chat/followed-chat'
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

const hear = (chat: FollowedChat, events: readonly AgentEvent[], keep = KEEP): FollowedChat => events.reduce((each, event, index) => chatHeard(each, { ...event, at: 1000 + index }, keep), chat)

function itemsOf(chat: FollowedChat): TranscriptItem[] {
  const { events, first } = chatEvents(chat)
  return foldTranscript(events, new Set(), first)
}

/** The rows of a chat as a person reads them: the person's words, the agent's, and each call. */
function rows(chat: FollowedChat, ends = false): string[] {
  return itemsOf(chat).flatMap((item) => {
    if (item.kind === 'prompt') return [`> ${item.text}`]
    if (item.kind === 'text') return [item.streaming ? `${item.text}...` : item.text]
    if (item.kind === 'tools') return item.calls.map((each) => `${each.id}${each.result === null ? ' runs' : ''}${each.subagent?.status === null ? ' runs in the background' : ''}`)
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

/** The random conversations of one run, and rare ones a longer run found: each alone catches a rule left out or a fault once made. */
const SEEDS = 1500
const RARE = [1660, 5116, 5484, 27350, 38955, 44316, 52665, 95140]

/**
 * One random conversation over a few connections: what is wrong with the chat after a step, or null. Its blocks come with
 * their deltas, messages are sent during a turn, Subagents end in the background, turns of Codex fail with an end the file
 * holds too, and the link may drop again before anything was read. By the seed the reads bring the whole file or its last
 * events, and the messages have words of their own or the same ones again. `events`: so many the client keeps.
 */
function wrongIn(seed: number, events = KEEP.events): { step: string; got: string[]; want: string[] } | null {
  let state = seed * 7919
  const some = (most: number): number => Math.floor(((state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff) / 0x80000000) * most)
  const alike = seed % 2 === 0
  const most = seed % 3 === 0 ? 7 : Infinity
  const codex = seed % 5 < 2
  const keep = { ...KEEP, events }
  const capped = events < KEEP.events

  // What the stream says, and what the file holds with the count of events after which it was written.
  const said: AgentEvent[] = []
  const written: { after: number; event: AgentEvent }[] = []
  const write = (event: AgentEvent): number => written.push({ after: said.length, event })
  const both = (event: AgentEvent): void => {
    said.push(event)
    write(event)
  }
  const waits: number[] = []
  const working: AgentEvent[] = []
  for (let turn = 0, step = 0; turn < 2 + some(4); turn += 1) {
    const words = (each: number): string => (alike ? (['go', 'yes'][some(2)] as string) : `say ${each}`)
    const opening = words(step)
    said.push(prompt(opening))
    write(typed(opening))
    for (let left = 1 + some(4); left > 0; left -= 1, step += 1) {
      if (working.length > 0 && some(3) === 0) both(working.shift() as AgentEvent)
      if (some(2) === 0) {
        said.push(...[delta('wor'), delta('ds')].slice(some(3)))
        both(text(codex ? `m${step}` : `m${turn}`, `words ${step}`))
        continue
      }
      both(call(`t${step}`))
      if (some(4) === 0) {
        const launched = { type: 'subagent', phase: 'started', taskId: `a${step}`, toolUseId: `t${step}`, description: null, subagentType: null, status: null, summary: null } satisfies AgentEvent
        both(launched)
        working.push({ ...launched, phase: 'finished', status: 'completed' })
      }
      const during = some(4) === 0 ? words(step + 100) : null
      const sent = said.length
      if (during !== null) said.push(prompt(during))
      both(answer(`t${step}`))
      if (during === null) continue
      write(typed(during))
      for (let each = sent + 1; each < said.length; each += 1) waits.push(each)
    }
    const failed = codex && some(2) === 0
    const end = { ...result, isError: failed, subtype: failed ? 'error' : 'success', error: `turn ${turn}`, durationMs: seed % 4 === 3 ? 0 : 1000 + turn } as AgentEvent
    said.push(end)
    if (failed) write(end)
  }
  const inFile = (from: number, to: number): AgentEvent[] => written.filter(({ after }) => after > from && after <= to).map(({ event }) => event)

  const told = (chat: FollowedChat): string[] => rows(chat).filter((row) => !row.endsWith('...'))
  const names = (list: readonly string[]): string[] => list.map((row) => row.split(' runs')[0] as string)
  const all = names(told(hear(EMPTY_CHAT, said)))
  let at = some(said.length)
  let read = 0
  let start = 0
  let unread = false
  let chat = EMPTY_CHAT
  let trace = ''
  let bad: ReturnType<typeof wrongIn> = null
  const check = (step: string, whole = false): void => {
    trace += ` ${step}`
    if (bad !== null) return
    const got = names(told(chat))
    let place = 0
    const ordered = got.every((row) => (place = all.indexOf(row, place) + 1) > 0)
    const ends = itemsOf(chat).flatMap((item) => (item.kind === 'result' ? [item.event.error] : []))
    if (!ordered || new Set(ends).size !== ends.length) bad = { step: trace, got: [...got, ...ends.map(String)], want: all }
    // All of the file was read: the chat is the end of the conversation, with the states of its calls and Subagents.
    const now = told(hear(EMPTY_CHAT, said.slice(0, at)))
    const last = told(chat)
    if (bad === null && whole && !unread && ((!capped && last.length < Math.min(now.length, told({ ...EMPTY_CHAT, log: { ...EMPTY_CHAT.log, events: inFile(start, at) } }).length)) || (capped && last.length === 0 && now.length > 0) || last.join('\n') !== now.slice(now.length - last.length).join('\n'))) bad = { step: `${trace} whole`, got: last, want: now }
  }
  const hearSome = (count: number): void => {
    for (const event of said.slice(at, at + count)) {
      chat = hear(chat, [event], keep)
      at += 1
      check(`heard${at}`)
    }
  }
  const connections = 1 + some(4)
  for (let connection = 0; connection < connections; connection += 1) {
    if (connection > 0) at = Math.min(said.length, at + some(8))
    chat = chatFollowed(chat)
    check(`followed${at}`)
    hearSome(some(4))
    if (connection > 0 && some(3) === 0) continue
    const to = Math.max(read, at - some(3))
    // A read brings at least one event with an id, or the whole file.
    const from = Math.max(start, to - most)
    start = inFile(from, to).some((event) => 'messageId' in event || 'toolUseId' in event || 'id' in event) ? from : start
    // What the stream told in the hole and the file holds later, no read brought: nothing says that it is missing. And two
    // messages with the same words are told apart only by a read that holds both.
    unread ||= (alike && (start > 0 || capped)) || inFile(read, start).some((event) => event.type === 'notice' || event.type === 'subagent')
    chat = chatRead(chat, inFile(start, to), 'end', keep)
    if (capped) chat = chatFromFile(chat)
    check(`read${start}-${to}`)
    read = to
    if (some(5) === 0) continue
    hearSome(some(4))
    chat = chatRead(chat, inFile(to, at), 'cursor', keep)
    read = at
    check(`read${to}-${at}`, !alike && !waits.includes(at))
    hearSome(some(10))
  }
  hearSome(said.length)
  chat = chatRead(chat, inFile(start, at), 'end', keep)
  check(`read${start}-${at}`, true)
  chat = chatFollowed(chat)
  check('followed', true)
  if (bad !== null) (bad as { step: string }).step += ` | ${said.map((each) => (each.type === 'prompt' ? `>${each.text}` : each.type === 'text' ? each.text : each.type === 'tool_use' ? each.id : each.type === 'tool_result' ? `/${each.toolUseId}` : each.type === 'subagent' ? `${each.phase}:${each.taskId}` : each.type)).join(', ')}`
  return bad
}

/**
 * A random client that keeps `events` of them, as the phone reads: on from its cursor, as far as the file was written by then, or
 * anew with the end of it. Whenever nothing can be missing any more (all before the last follow was read, all after it heard),
 * the chat is the end of the conversation without a hole. What is wrong, or null.
 */
function holeIn(seed: number, events: number): { step: string; got: string[]; want: string[] } | null {
  let state = seed * 7919
  const some = (most: number): number => Math.floor(((state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff) / 0x80000000) * most)
  const keep = { ...KEEP, events }
  const said: { live: AgentEvent; file: AgentEvent | null; row: string | null }[] = []
  for (let n = 0; n < 60; n += 1) {
    const kind = some(5)
    if (kind === 0) said.push({ live: prompt(`say ${n}`), file: typed(`say ${n}`), row: `> say ${n}` })
    else if (kind === 1) said.push({ live: { ...result, durationMs: n + 1 } as AgentEvent, file: null, row: null })
    else if (kind === 2) said.push({ live: text(`m${n}`, `words ${n}`), file: text(`m${n}`, `words ${n}`), row: `words ${n}` })
    else said.push({ live: call(`t${n}`), file: call(`t${n}`), row: `t${n}` }, { live: answer(`t${n}`), file: answer(`t${n}`), row: null })
  }
  const inFile = (from: number, to: number): AgentEvent[] => said.slice(from, to).flatMap((each) => (each.file === null ? [] : [each.file]))
  let [at, read, followed, begins, trace] = [0, 0, 0, 0, '']
  let chat = chatFollowed(EMPTY_CHAT)
  while (at < said.length) {
    const act = some(6)
    if (act < 3) {
      const to = Math.min(said.length, at + 1 + some(events))
      chat = hear(chat, said.slice(at, to).map((each) => each.live), keep)
      at = to
      trace += ` heard${at}`
    } else if (act === 3) {
      at = followed = Math.min(said.length, at + some(events * 2))
      chat = chatFollowed(chat)
      trace += ` followed${at}`
    } else if (act === 4) {
      // Asked a while ago: the file was not written to its end by then.
      const to = some(3) === 0 ? read + some(at - read + 1) : at
      chat = chatRead(chat, inFile(read, to), 'cursor', keep)
      trace += ` read${read}-${to}`
      read = to
    } else if (some(4) === 0) {
      // With an event that has an id, or the whole file.
      let from = Math.max(0, at - 1 - some(events * 2))
      while (from > 0 && said.slice(from, at).every(({ file }) => file === null || file.type === 'notice')) from -= 1
      chat = chatFromFile(chatRead(chat, inFile(from, at), 'end', keep))
      trace += ` end${from}-${at}`
      read = at
      begins = from
    }
    if (read < followed) continue
    const got = rows(chat).map((row) => row.split(' runs')[0]!)
    const want = said.slice(0, at).flatMap(({ row }) => (row === null ? [] : [row]))
    // Three quarters of what it keeps are there, but for what an end of the file that was read since did not hold.
    const least = said.slice(Math.max(begins, at - Math.floor(events * 0.75)), at).filter(({ row }) => row !== null).length
    if (got.length < least || got.join('\n') !== want.slice(want.length - got.length).join('\n')) return { step: trace, got, want }
  }
  return null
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
            chat = chatFollowed(chatRead(chat, file(1, Math.min(2, lost)), 'cursor', KEEP))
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
    // The first message of the new one was missed, and has the words of the old one.
    const same = hear(chatFollowed(EMPTY_CHAT), [prompt('go'), text('m1', 'Gone.'), { type: 'renamed', from: 'sdk-1', newConversation: true }])
    expect(rows(chatRead(same, [typed('go')], 'end', KEEP))).toEqual(['> go'])
  })

  it('puts what was missed of a turn before the end of that turn', () => {
    // The connection was away for the answer of t2 and the last words; the end of the turn came live.
    const chat = hear(chatFollowed(hear(chatFollowed(EMPTY_CHAT), live(0, 5))), live(7, 8))
    expect(rows(chatRead(chat, file(0, 7), 'end', KEEP), true)).toEqual([...WHOLE.slice(0, 5), '(end)'])
    // The next message was heard too, and the connection was lost again before the file was read.
    const later = chatFollowed(hear(chat, live(8, 9)))
    expect(rows(chatRead(later, file(0, 9), 'end', KEEP), true)).toEqual([...WHOLE.slice(0, 5), '(end)', '> continue'])
    // Or the next message was missed in the second hole.
    expect(rows(chatRead(chatFollowed(chat), file(0, 9), 'end', KEEP), true)).toEqual([...WHOLE.slice(0, 5), '(end)', '> continue'])
  })

  it('keeps a message sent during a turn before what the agent went on with, though the file does not hold it yet', () => {
    const chat = chatFollowed(hear(chatFollowed(EMPTY_CHAT), [prompt('look at it'), call('t1'), prompt('and the tests')]))
    expect(rows(chatRead(chat, [typed('look at it'), call('t1'), answer('t1'), text('m1', 'One.')], 'end', KEEP))).toEqual(['> look at it', 't1', '> and the tests', 'One.'])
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

  it('puts a message missed during a turn before the answer to it, while that is written and after', () => {
    // Sent from the desktop while t1 ran; the phone came after it, and the file holds it once the agent took it.
    let chat = hear(chatRead(chatFollowed(EMPTY_CHAT), [typed('look at it'), call('t1')], 'end', KEEP), [answer('t1')])
    chat = chatRead(chat, [answer('t1'), typed('and the tests')], 'cursor', KEEP)
    const before = ['> look at it', 't1', '> and the tests']
    expect(rows(chat)).toEqual(before)
    chat = hear(chat, [delta('Both ')])
    expect(rows(chat)).toEqual([...before, 'Both ...'])
    chat = hear(chat, [delta('are fine.'), text('m1', 'Both are fine.'), result])
    expect(rows(chat)).toEqual([...before, 'Both are fine.'])
    expect(rows(chatFollowed(chat))).toEqual([...before, 'Both are fine.'])
  })

  it('ends a Subagent that ended while the client was away, with nothing else missed', () => {
    const launched = { type: 'subagent', phase: 'started', taskId: 'a1', toolUseId: 't1', description: 'Look', subagentType: null, status: null, summary: null } satisfies AgentEvent
    const ended = { ...launched, phase: 'finished', status: 'completed' } satisfies AgentEvent
    const statusOf = (chat: FollowedChat): unknown => itemsOf(chat).flatMap((item) => (item.kind === 'tools' ? item.calls.map((each) => each.subagent?.status) : []))
    const heard = [prompt('look at it'), call('t1'), launched, answer('t1'), text('m1', 'It runs.'), result]
    const away = chatFollowed(hear(chatFollowed(EMPTY_CHAT), heard))
    expect(statusOf(away)).toEqual([null])
    const written = [typed('look at it'), call('t1'), answer('t1'), launched, text('m1', 'It runs.'), ended]
    let chat = chatRead(away, written, 'end', KEEP)
    expect(statusOf(chat)).toEqual(['completed'])
    chat = hear(chat, [delta('It'), text('m2', 'It is done.')])
    expect(statusOf(chat)).toEqual(['completed'])
    expect(statusOf(chatFollowed(chat))).toEqual(['completed'])
    // The file may name the end only after words that were heard.
    const late = chatRead(hear(away, [text('m2', 'And more.')]), [...written.slice(0, -1), text('m2', 'And more.'), ended], 'end', KEEP)
    expect(statusOf(late)).toEqual(['completed'])
    // Set to work again since (a Codex Subagent keeps its id): the older end does not end it.
    const again = chatRead(hear(away, [ended, launched]), written, 'end', KEEP)
    expect(statusOf(again)).toEqual([null])
    // Heard after words the file has after it: it is told once.
    const once = chatRead(hear(away, [text('m2', 'And more.'), ended]), [...written, text('m2', 'And more.')], 'end', KEEP)
    expect(chatEvents(once).events.flatMap((each) => (each.type === 'subagent' ? [each.phase] : []))).toEqual(['started', 'finished'])
    // A start only the file has, with nothing missed there, is not shown: the stream did not tell it.
    const quiet = hear(chatFollowed(EMPTY_CHAT), [prompt('look at it'), call('t1'), answer('t1'), text('m1', 'It runs.')])
    expect(statusOf(chatRead(quiet, written.slice(0, -1), 'end', KEEP))).toEqual([undefined])
  })

  it('begins with what was read when the link dropped again before a read, and the read begins inside the first hole', () => {
    const talk = [typed('one'), text('a', 'A'), typed('two'), text('b', 'B'), typed('three'), text('c', 'C'), typed('four'), text('d', 'D')]
    let chat = hear(chatFollowed(EMPTY_CHAT), [prompt('one'), text('a', 'A'), result])
    chat = chatFollowed(hear(chatFollowed(chat), [prompt('four'), text('d', 'D'), result]))
    expect(rows(chatRead(chat, talk.slice(4), 'end', KEEP))).toEqual(['> three', 'C', '> four', 'D'])
    expect(rows(chatRead(chat, talk.slice(6), 'end', KEEP))).toEqual(['> four', 'D'])
    expect(rows(chatRead(chat, talk, 'end', KEEP))).toEqual(['> one', 'A', '> two', 'B', '> three', 'C', '> four', 'D'])
    // Read at last, the hole is no hole: a later read that begins after it leaves the older turns.
    const whole = chatFollowed(chatRead(chat, talk, 'end', KEEP))
    expect(rows(chatRead(whole, talk.slice(6), 'end', KEEP))).toEqual(['> one', 'A', '> two', 'B', '> three', 'C', '> four', 'D'])
  })

  it('begins with what was read when only the first message of the Session was heard before the hole', () => {
    const chat = hear(chatFollowed(hear(chatFollowed(EMPTY_CHAT), [prompt('one')])), [text('d', 'D')])
    expect(rows(chatRead(chat, [typed('three'), text('c', 'C'), typed('four'), text('d', 'D')], 'end', KEEP))).toEqual(['> three', 'C', '> four', 'D'])
  })

  it('begins with what was read after /clear, a message and a short loss of the link', () => {
    const cleared = { type: 'command', name: '/clear', args: '' } satisfies AgentEvent
    const renamed: AgentEvent = { type: 'renamed', from: 'sdk-1', newConversation: true }
    const old = hear(chatRead(chatFollowed(EMPTY_CHAT), [typed('go'), text('m1', 'Gone.')], 'end', KEEP), [prompt('/clear'), renamed])
    expect(rows(old)).toEqual(['> go', 'Gone.', '> /clear'])
    let chat = chatFollowed(hear(chatRead(old, [cleared], 'end', KEEP), [prompt('new')]))
    chat = chatRead(chat, [cleared, typed('new')], 'end', KEEP)
    expect(rows(chat)).toEqual(['> new'])
    chat = hear(chatRead(chat, [], 'cursor', KEEP), [text('n1', 'New.'), call('t2')])
    expect(rows(chat)).toEqual(['> new', 'New.', 't2 runs'])
    // The first read may come after the message and the loss.
    chat = chatRead(chatFollowed(hear(old, [prompt('new')])), [cleared, typed('new')], 'end', KEEP)
    expect(rows(hear(chat, [text('n1', 'New.')]))).toEqual(['> new', 'New.'])
  })

  it('keeps a request that waits for the person when the older turns go', () => {
    const request = (requestId: string): AgentEvent => ({ type: 'permission_request', requestId, toolName: 'Bash', input: {} }) as unknown as AgentEvent
    const resolved = { type: 'permission_resolved', requestId: 'r1', decision: 'allow_once' } as unknown as AgentEvent
    const old = hear(chatFollowed(EMPTY_CHAT), [prompt('one'), text('a', 'A'), request('r1'), resolved, request('r2')])
    const chat = chatRead(hear(chatFollowed(old), [request('r2'), text('d', 'D')]), [typed('three'), text('c', 'C'), typed('four'), text('d', 'D')], 'end', KEEP)
    expect(rows(chat)).toEqual(['> three', 'C', '> four', 'D'])
    expect(chatEvents(chat).events.flatMap((each) => ('requestId' in each ? [each.requestId] : []))).toEqual(['r2'])
  })

  it('ends a turn of Codex once after two lost connections in a row, as the file has it', () => {
    // The file of Codex holds the end of a turn that failed; the length is not told for one that ended with an error of its own.
    for (const durationMs of [1200, 0]) {
      const failed = { ...result, isError: true, subtype: 'error', error: 'stopped', durationMs } as unknown as AgentEvent
      const alone = chatFollowed(hear(chatFollowed(hear(chatFollowed(EMPTY_CHAT), [prompt('look at it'), call('t1')])), [failed]))
      const asked = [typed('look at it'), call('t1'), answer('t1')]
      const next = hear(alone, [prompt('continue')])
      expect(rows(chatRead(next, [...asked, failed, typed('continue')], 'end', KEEP), true), `${durationMs}`).toEqual(['> look at it', 't1', '(end)', '> continue'])
      // A message sent during the turn is read before its end is written, and that read is kept over another connection.
      const during = [...asked, typed('and the tests')]
      const whole = ['> look at it', 't1', '> and the tests', '(end)']
      expect(rows(chatRead(chatFollowed(chatRead(alone, during, 'end', KEEP)), [...during, failed], 'end', KEEP), true), `${durationMs}`).toEqual(whole)
      const more = [...during, call('t2'), answer('t2')]
      expect(rows(chatRead(chatFollowed(chatRead(alone, more, 'end', KEEP)), [...more, failed], 'end', KEEP), true), `${durationMs}`).toEqual([...whole.slice(0, 3), 't2', '(end)'])
    }
  })

  it('takes two ends of turns for one by the length of the turn, or when one of them does not tell it', () => {
    const failed = (durationMs: number): AgentEvent => ({ ...result, isError: true, subtype: 'error', error: 'stopped', durationMs }) as unknown as AgentEvent
    const away = chatFollowed(hear(chatFollowed(EMPTY_CHAT), [prompt('look at it'), call('t1')]))
    const written = [typed('look at it'), call('t1'), answer('t1'), failed(1200)]
    for (const heard of [1200, 0]) expect(rows(chatRead(chatFollowed(hear(away, [failed(heard)])), written, 'end', KEEP), true), `${heard}`).toEqual(['> look at it', 't1', '(end)'])
    // The end of a later turn, which the file does not hold yet.
    const later = chatRead(hear(away, [failed(700)]), [...written, typed('continue'), call('t2'), answer('t2')], 'end', KEEP)
    expect(rows(later, true)).toEqual(['> look at it', 't1', '(end)', '> continue', 't2', '(end)'])
    const twice = chatRead(chatFollowed(hear(away, [failed(700)])), [...written, typed('continue'), call('t2'), answer('t2')], 'end', KEEP)
    expect(chatEvents(twice).events.flatMap((each) => (each.type === 'result' ? [each.durationMs] : []))).toEqual([1200, 700])
  })

  it('leaves the older turns too when a message of the same words stands in them', () => {
    const chat = hear(chatFollowed(hear(chatFollowed(hear(chatFollowed(EMPTY_CHAT), [prompt('yes')])), [prompt('go')])), [answer('t6')])
    expect(rows(chatRead(chat, [text('m5', 'Five.'), typed('yes'), call('t6'), answer('t6')], 'end', KEEP))).toEqual(['Five.', '> yes', 't6'])
  })

  it('shows any conversation in the order of its file, after each step of heard and read', () => {
    for (const seed of [...Array.from({ length: SEEDS }, (_, index) => index + 1), ...RARE]) {
      const bad = wrongIn(seed)
      expect(bad, `seed ${seed}`).toBeNull()
    }
  })

  it('has no hole either when the client keeps fewer events than the conversation has: it begins later', () => {
    for (const events of [5, 8, 12, 20])
      for (let seed = 1; seed <= SEEDS; seed += 1) {
        expect(wrongIn(seed, events), `seed ${seed}, keeps ${events}`).toBeNull()
        expect(holeIn(seed, events), `seed ${seed}, keeps ${events}`).toBeNull()
      }
  })

  it('leaves a read out that ends before the rest of the chat begins, and says nothing of what is between', () => {
    const few = { ...KEEP, events: 5 }
    const words = (from: number, to: number): AgentEvent[] => Array.from({ length: to - from }, (_, n) => text(`w${from + n}`, `word ${from + n}`))
    const heard = hear(chatFollowed(chatRead(chatFollowed(EMPTY_CHAT), words(0, 2), 'end', few)), words(4, 12), few)
    expect(rows(heard)).toEqual(['word 8', 'word 9', 'word 10', 'word 11'])
    // The file was written as far as word 3 when it was asked for: words 4 to 7 would be missing between the two.
    expect(rows(chatRead(heard, words(2, 4), 'cursor', few))).toEqual(['word 8', 'word 9', 'word 10', 'word 11'])
    // With one event of the two in common nothing is missing between them.
    expect(rows(chatRead(heard, words(6, 9), 'cursor', few))).toEqual(['word 6', 'word 7', 'word 8', 'word 9', 'word 10', 'word 11'])
  })

  it('takes a message that was missed right before the follow and is written later, also after the oldest events went', () => {
    const few = { ...KEEP, events: 10 }
    const words = Array.from({ length: 11 }, (_, n) => text(`w${n}`, `word ${n}`))
    let chat = chatFollowed(chatRead(chatFollowed(EMPTY_CHAT), words.slice(0, 6), 'end', few))
    // The file tells of what came after the follow already, and not of the message yet.
    chat = chatRead(hear(chat, words.slice(6, 7), few), words.slice(6, 7), 'cursor', few)
    chat = hear(chat, words.slice(7), few)
    expect(rows(chat)).toEqual(['word 3', 'word 4', 'word 5', 'word 6', 'word 7', 'word 8', 'word 9', 'word 10'])
    chat = chatRead(chat, [...words.slice(7, 8), typed('and the names'), ...words.slice(8)], 'cursor', few)
    expect(rows(chat)).toEqual(['word 3', 'word 4', 'word 5', 'word 6', 'word 7', '> and the names', 'word 8', 'word 9', 'word 10'])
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
    // The stream told it before the words the file has it after, and a hole lies behind those: one.
    const sooner = hear(chatFollowed(hear(chatFollowed(EMPTY_CHAT), [prompt('look at it'), noticed, text('m1', 'One.')])), [text('m2', 'Two.')])
    expect(rows(chatRead(sooner, written, 'end', KEEP))).toEqual(['> look at it', note, 'One.', 'Two.'])
    // A read that holds nothing the person or the agent said tells no place.
    expect(rows(chatRead(missed, [noticed], 'end', KEEP))).toEqual(['> look at it', 'One.'])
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

describe('a chat that begins anew with the end of its file', () => {
  it('holds nothing from above that end, whatever of it was heard, and loses nothing after it', () => {
    const heard = hear(chatFollowed(EMPTY_CHAT), live(0, 13))
    for (let from = 1; from < 10; from += 1) {
      const chat = chatFromFile(chatRead(heard, file(from, 12), 'end', KEEP))
      // As one that was opened only now.
      expect(rows(chat), String(from)).toEqual(rows(hear(chatRead(chatFollowed(EMPTY_CHAT), file(from, 12), 'end', KEEP), live(12, 13))))
      expect(rows(hear(chat, live(13, 15))).slice(-2), String(from)).toEqual(['t3', 'Done.'])
    }
  })

  it('keeps all that was heard when the file does not hold any of it yet', () => {
    const chat = chatRead(hear(chatFollowed(EMPTY_CHAT), live(5, 7)), file(0, 4), 'end', KEEP)
    expect(chatFromFile(chat)).toBe(chat)
    expect(rows(chat)).toEqual(['> look at it', 'I read two files.', 't1', 'Both are fine.'])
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
    const chat = hear(chatFollowed(EMPTY_CHAT), live(7, 10))
    const key = keyOf(chat)
    expect(key).toBeDefined()
    expect(keyOf(chatRead(chat, file(0, 10), 'end', KEEP))).toBe(key)
    const few = { ...KEEP, events: 4 }
    const later = chatHeard(chatHeard(chat, { ...(live(10, 11)[0] as AgentEvent), at: 1 }, few), { ...(live(11, 12)[0] as AgentEvent), at: 2 }, few)
    expect(later.log.events).toHaveLength(3)
    expect(keyOf(later)).toBe(key)
    // The file still holds what the log let go.
    expect(rows(chatRead(later, file(4, 12), 'end', KEEP))).toEqual(['t2', 'Both are fine.', '> continue', 'Done.', '> continue'])
  })
})
