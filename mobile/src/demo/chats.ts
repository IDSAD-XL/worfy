// The chats of a made-up computer (home.ts), with invented words: what stands in the file of each, and an agent that answers what is
// written to it. Its file is read by the same windows as a real one, so «Load earlier» has something to load.
//
// What a UI test writes decides what becomes of it: «Refuse this» is refused, «Lose this» ends the connection before the answer and
// never arrives. In the scene `talks` the agent of the first chat goes on speaking; in `long` the file of it has 1 MB; in `lines` a
// message and a file in an answer have 5,000 lines each; in `leaves` the computer is gone a few seconds after a chat was read. In
// `polls` three chats wait with a round of questions: one of five, one that somebody at the computer answers in the moment in which the
// phone does, and one whose round lies above what the phone reads at once.
import type { z } from 'zod'
import type { AgentEvent, QueueSnapshot } from '../../../src/shared/agent/events'
import type { agentControls, agentFollow, agentSend } from '../../../src/shared/ipc/agent'
import type { claudeHomeTranscript } from '../../../src/shared/ipc/claude-home'
import type { HomeChat, HomeProject } from '../../../src/shared/ipc/home'
import type { SessionNodeView } from '../../../src/shared/ipc/sessions'
import { answerText, isAnswer } from '../../../src/shared/polls/answer'

type Answer<C extends { output: z.ZodType }> = z.input<C['output']>

const NOW = Date.now()
const MINUTE = 60_000
let ids = 0
const id = (kind: string): string => `${kind}-${(ids += 1)}`

/** The events of a file, one after the other, from `minutes` ago on. */
function script(minutes: number, ...parts: ((at: number) => AgentEvent[])[]): AgentEvent[] {
  let at = NOW - minutes * MINUTE
  return parts.flatMap((part) => {
    const events = part(at)
    at = (events.at(-1)?.at ?? at) + 1_000
    return events
  })
}
const me = (text: string, over: object = {}) => (at: number): AgentEvent[] => [{ type: 'notice', kind: 'user', text, at, ...over }]
const says = (text: string) => (at: number): AgentEvent[] => [{ type: 'text', text, messageId: id('m'), parentToolUseId: null, synthetic: false, at }]
/** A call and its answer, `seconds` later; without them it runs. */
const step = (name: string, input: object, seconds: number | null = 4, failed = '') => (at: number): AgentEvent[] => {
  const call = id('t')
  const begun: AgentEvent = { type: 'tool_use', id: call, name, input, parentToolUseId: null, at }
  return seconds === null ? [begun] : [begun, { type: 'tool_result', toolUseId: call, content: failed === '' ? 'ok' : failed, isError: failed !== '', parentToolUseId: null, at: at + seconds * 1_000 }]
}
const pause = (minutes: number) => (at: number): AgentEvent[] => [{ type: 'quiet', quietSince: null, at: at + minutes * MINUTE }]
const helper = (description: string, summary: string | null) => (at: number): AgentEvent[] => {
  const call = id('t')
  const task = id('task')
  const about = { taskId: task, toolUseId: call, description, subagentType: 'Explore' }
  return [
    { type: 'tool_use', id: call, name: 'Agent', input: { description, prompt: description }, parentToolUseId: null, at },
    { type: 'subagent', phase: 'started', ...about, status: null, summary: null, at: at + 100 },
    ...(summary === null ? [] : [{ type: 'subagent', phase: 'finished', ...about, status: 'completed', summary, at: at + 40_000 } as AgentEvent, { type: 'tool_result', toolUseId: call, content: summary, isError: false, parentToolUseId: null, at: at + 41_000 } as AgentEvent]),
  ]
}
const asked = (question: string, answer: string) => (at: number): AgentEvent[] => {
  const call = id('t')
  return [
    { type: 'tool_use', id: call, name: 'AskUserQuestion', input: { questions: [{ question, header: 'Order', multiSelect: false, options: [{ label: answer, description: '' }, { label: 'The oldest first', description: '' }] }] }, parentToolUseId: null, at },
    { type: 'tool_result', toolUseId: call, content: `Your questions have been answered: "${question}"="${answer}". You can now continue with these answers in mind.`, isError: false, parentToolUseId: null, at: at + 60_000 },
  ]
}

const TABLE = '| Order | Now | With the filter |\n|---|--:|--:|\n| The newest first | 420 ms | 35 ms |\n| By the state of the return | 510 ms | 40 ms |\n| By the name of the buyer | 1 300 ms | 55 ms |'
const CODE = "```ts\nexport const open = (all: readonly Return[]) => all.filter(({ state }) => state !== 'done').sort(newestFirst)\n\nconst newestFirst = (a: Return, b: Return) => b.at - a.at\n```"

const q = (n: number, title: string, body: string, advice: string): string => `\u2753 **Q${n}** - **${title}**: ${body}\n\n\u27a1\ufe0f ${advice}`
/** The rounds of questions, by the Node of their chat: home.ts says of the same ones that they wait. */
export const ROUNDS = {
  'returns-orchestrator': q(1, 'A return after 30 days', 'do we refuse it, or does the shop decide each time?', 'The shop decides: there are four in a month.'),
  money: [
    'I read how a refund is made. Five things are open.\n\n' + q(1, 'Where the money goes', 'the buyer paid in one of three ways.\n\n- (a) **Back to the card** \u2014 takes three days\n- (b) **To the balance of the shop** \u2014 at once, and it stays with us\n- (c) **The buyer chooses** \u2014 one more page', '(c): nobody likes to be asked twice, and the page is there already.'),
    q(2, 'The mail', 'does the buyer get one when the money is on its way?', 'Yes, with the day it comes.'),
    q(3, 'Who starts it', 'who presses the button?\n\n- (a) the shop\n- (b) the buyer', '(a) the shop, after it has seen the parcel.'),
    q(4, 'Old orders', 'what happens with those that were paid before `v2`?', 'We leave them: a person looks at each.'),
    q(5, 'The name of the page', 'what stands over it?', '\u201cYour money\u201d. \u201cRefund\u201d is a word of the bank.'),
  ].join('\n\n---\n\n'),
  raced: [q(1, 'The paper', 'which one does the label need?\n\n- (a) A6\n- (b) A5', '(a) A6, it fits every parcel.'), q(2, 'The printer at home', 'do we say that one is needed?', 'Yes, before the order is paid.')].join('\n\n---\n\n'),
  far: q(1, 'The night', 'does the export run at night?', 'Yes, at three.'),
}
/** Of a round that somebody answers at the computer: two questions, and another answer than the first advice. */
const RACED = answerText([
  { n: 1, title: 'The paper', given: { kind: 'option', letter: 'b', label: 'A5' } },
  { n: 2, title: 'The printer at home', given: { kind: 'yes' } },
])
const MONEY = (): AgentEvent[] => script(26, me('The refund gets a page of its own. Ask me what is open.'), step('Read', { file_path: 'src/refund/make.ts' }), step('Grep', { pattern: 'refund' }, 2), says(ROUNDS.money))
const PAPER = (): AgentEvent[] => script(31, me('The label is printed at home. Ask me what you need.'), step('Read', { file_path: 'src/label/print.ts' }), says(ROUNDS.raced))
/** More than one read of its file stands under the round. */
const FAR = (): AgentEvent[] => script(600, me('The export gets a time of its own.'), says(ROUNDS.far), ...Array.from({ length: 80 }, (_, n) => says(`Report ${n + 1} of the night.\n\n${'The export wrote its rows and found nothing that is missing. '.repeat(160)}`)))

const LIST = (): AgentEvent[] =>
  script(
    74,
    me('The list of returns needs a filter: open, done, all. Open stands there first.', { attachments: [{ kind: 'file', name: 'returns-now.csv', ext: 'csv' }] }),
    says('I read how the list is made, then I say what I change.'),
    step('Read', { file_path: 'src/returns/list.ts' }),
    step('Read', { file_path: 'src/returns/sort.ts' }),
    step('Grep', { pattern: 'newestFirst' }, 2),
    step('Bash', { command: 'npm test -- returns/list' }, 48),
    says(`## What I found\n\nThe list reads **every** return and sorts it in the browser. With 20 000 of them that takes a second:\n\n${TABLE}\n\nSo the filter goes to the server, and \`list.ts\` keeps only what a person sees:\n\n${CODE}\n\n1. The server gets \`state\` and \`after\`.\n2. The page asks again when a person presses another filter.\n3. The old address works on:\n   - a link in a mail opens *all*\n   - a link without a filter opens *open*`),
    pause(9),
    asked('Which order do the open ones have?', 'The newest first'),
    helper('Look for other places that read the list', 'Two places read it: the export and the mail of the week.'),
    me('Good. The export stays as it is.'),
    step('Edit', { file_path: 'src/returns/list.ts' }, 3),
    step('Edit', { file_path: 'src/returns/server.ts' }, 3),
    step('Bash', { command: 'npm test -- returns' }, 61, '1 failed: a return without a date stands last'),
    step('Edit', { file_path: 'src/returns/sort.ts' }, 2),
    step('Bash', { command: 'npm test -- returns' }, 58),
    says('One return had no date, and the new order put it first. It stands last again, and the tests are green. I look at the page now.'),
    step('Skill', { skill: 'ship-ticket' }, 1),
    // Its host stands in the chat: what React Native reads out of an address is its own code, and not that of Node.
    step('WebFetch', { url: 'https://shop.example.com:8443/returns?state=open' }, null),
  )
const MAIL = (): AgentEvent[] =>
  script(
    60,
    me('Write the mail that says that the money is on its way.'),
    step('Skill', { skill: 'brainstorm' }, 1),
    says('Two texts are ready, a short one and one that names the day the money comes.'),
  )
const LABEL = (): AgentEvent[] => script(9, me('The label is printed at home, in A6.'), step('Read', { file_path: 'src/label/print.ts' }), says('The printer needs its own format. I install the package that knows it.'))
const LEAD = (): AgentEvent[] =>
  script(
    40,
    me('Start Wave 4.'),
    step('Bash', { command: 'epic-status returns' }, 2),
    says('Wave 4 has six Tickets. Two are in work:\n\n- **18**, the list of returns\n- **19**, a return is undone\n\nThe label waits for the printer, so it goes last.'),
    says(ROUNDS['returns-orchestrator']),
    helper('The list of returns', null),
    helper('A return is undone', null),
  )
const OLD = (): AgentEvent[] =>
  script(300, me('The basket is empty after a reload. Keep it.'), step('Read', { file_path: 'src/basket/store.ts' }), step('Edit', { file_path: 'src/basket/store.ts' }), step('Bash', { command: 'npm test -- basket' }, 21), says('The basket keeps its goods now: it lies in the storage of the browser until the order is paid.'))

/**
 * So much text as an agent writes in a day: about `bytes`, of whole turns. The list draws the answer to a turn into the place of
 * one some turns away: however many those are, by threes and fives some table comes into the place of a table.
 */
function long(bytes: number): AgentEvent[] {
  const turns: AgentEvent[][] = []
  for (let size = 0, turn = 1; size < bytes; turn += 1) {
    const about = `return ${turn}`
    const events = script(
      10_000 - turn * 10,
      me(`What happens with ${about}?`),
      step('Read', { file_path: `src/returns/${turn}.ts` }, 1),
      step('Bash', { command: `npm test -- returns/${turn}` }, 20),
      says(`Answer number ${turn}. The state of ${about} is \`open\`, and nothing else reads it.\n\n${turn % 5 === 0 || turn % 3 === 0 ? TABLE : turn % 5 === 2 ? CODE : '- The page shows it at once.\n- The mail names it the next morning.'}\n\n${`The buyer sees ${about} in the list until the shop has the parcel. `.repeat(6)}`),
    ).map((event) => (event.type === 'tool_result' ? { ...event, content: `line of a log of ${about}\n`.repeat(70) } : event))
    size += JSON.stringify(events).length
    turns.push(events)
  }
  return turns.flat()
}

/** Texts of 5,000 lines: one the person pasted, and a file the agent shows. Under them a table with a way out of the app. */
const LINES = (): AgentEvent[] => {
  const lines = (one: (n: number) => string): string => Array.from({ length: 5_000 }, (_, n) => one(n + 1)).join('\n')
  return script(
    20,
    me(lines((n) => `Line ${n} of the log`)),
    says(`The file that wrote it:\n\n\`\`\`ts\n${lines((n) => `export const value${n} = next(${n}, 'a word at the end of a line that is long')`)}\n\`\`\`\n\nWhere it is told:\n\n| Page | Said by |\n|---|---|\n| [The log](https://example.com/log) | The shop |\n| The file | The agent |`),
  )
}

const RESULT: AgentEvent = { type: 'result', subtype: 'success', isError: false, error: null, text: null, costUsd: 0, durationMs: 1, numTurns: 1, usage: { inputTokens: 1, outputTokens: 1, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 }, terminalReason: null, interrupted: false }

const OF_A_ROUND: Readonly<Record<string, () => AgentEvent[]>> = { money: MONEY, raced: PAPER, far: FAR }

interface Made {
  file: AgentEvent[]
  busy: boolean
  queue: QueueSnapshot
}

export interface Around {
  push: (channel: string, payload: unknown) => void
  /** The connection breaks off, and the phone finds the computer again. */
  drop: () => void
  /** It breaks off, and the computer is not there any more. */
  lose: () => void
  /** The list of the Projects changes. */
  list: (projectId: string, change: (project: HomeProject) => HomeProject) => void
}

/** The answers about the chats of a computer. `kind`: the scene, as in home.ts. */
export function madeChats(kind: string, { push, drop, lose, list }: Around): Record<string, (input: Record<string, unknown>) => unknown> {
  /** By the id of the file; `live-<x>` runs in `00000000-<x>` (home.ts). */
  const chats = new Map<string, Made>()
  const fileOf = (session: string): string => session.replace(/^live-/, '00000000-')
  function chatOf(session: string): Made {
    const name = fileOf(session)
    // Nothing was said yet in one that was just begun (new-session.ts).
    if (name.startsWith('00000000-new-') && !chats.has(name)) chats.set(name, { file: [], busy: false, queue: { items: [], paused: false } })
    const known = chats.get(name)
    if (known !== undefined) return known
    const file = name.endsWith('-list') ? (kind === 'long' ? long(1_000_000) : kind === 'lines' ? LINES() : LIST()) : name.endsWith('-mail') ? MAIL() : name.endsWith('-label') ? LABEL() : name.endsWith('-orchestrator') ? LEAD() : (OF_A_ROUND[name.replace('00000000-', '')] ?? OLD)()
    const made = { file, busy: (name.endsWith('-list') && kind !== 'long' && kind !== 'lines') || name.endsWith('-orchestrator'), queue: { items: [], paused: false } }
    chats.set(name, made)
    return made
  }

  const tell = (session: string, event: AgentEvent): void => push('agent.event', { sessionId: session, event: { ...event, at: event.at ?? Date.now() } })
  /** Told live, and written into the file. */
  function both(session: string, event: AgentEvent): void {
    const timed = { ...event, at: Date.now() }
    chatOf(session).file.push(timed)
    tell(session, timed)
  }
  function turn(session: string, busy: boolean): void {
    chatOf(session).busy = busy
    tell(session, { type: 'state', state: busy ? 'busy' : 'idle', error: null })
    if (!busy) tell(session, RESULT)
  }
  /** An answer comes word by word, and is written when it is whole. */
  function answer(session: string, text: string): void {
    turn(session, true)
    const parts = text.match(/\S+\s*/g) ?? []
    parts.forEach((part, n) => setTimeout(() => tell(session, { type: 'delta', kind: 'text', text: part, parentToolUseId: null }), 300 + n * 40))
    setTimeout(() => {
      both(session, { type: 'text', text, messageId: id('live'), parentToolUseId: null, synthetic: false })
      turn(session, false)
    }, 300 + parts.length * 40 + 60)
  }
  let talks: ReturnType<typeof setInterval> | undefined
  function talk(session: string): void {
    let said = 0
    talks ??= setInterval(() => both(session, { type: 'text', text: `Message ${(said += 1)} of the agent, while nobody asks for it.`, messageId: id('live'), parentToolUseId: null, synthetic: false }), 400)
  }

  let looks = 0
  /** What the person says reaches the agent; a round of questions waits no more then. */
  function hears(session: string, said: string): void {
    chatOf(session).file.push({ type: 'notice', kind: 'user', text: said, at: Date.now() })
    tell(session, { type: 'prompt', text: said })
    list('returns-shop', (project) => {
      const asks = project.asks.filter(({ target }) => target.kind !== 'session' || target.sessionId !== session || target.requestId !== undefined)
      return { ...project, asks, counts: { ...project.counts, waits: project.counts.waits - project.asks.length + asks.length } }
    })
  }

  return {
    'agent.follow': ({ sessions }): Answer<typeof agentFollow> => {
      const [first] = sessions as string[]
      if (kind === 'talks' && first !== undefined) talk(first)
      return {}
    },
    'agent.controls': ({ sessionId }): Answer<typeof agentControls> => {
      const { busy, queue } = chatOf(String(sessionId))
      // The phone looks once more before its answer goes: somebody was faster by then.
      if (sessionId === 'live-raced' && (looks += 1) === 2) hears('live-raced', RACED)
      return { settings: { model: null, effort: null, permissionMode: 'default' }, queue, turn: busy }
    },
    'agent.send': ({ sessionId, text }): Answer<typeof agentSend> => {
      const session = String(sessionId)
      const said = String(text)
      if (said === 'Refuse this') throw new Error('The queue is full')
      if (said === 'Lose this') drop()
      if (said === 'Lose this') return {}
      const { busy, queue } = chatOf(session)
      if (busy) {
        queue.items.push({ id: id('queued'), text: said })
        setTimeout(() => tell(session, { type: 'queue', ...queue }), 50)
        return {}
      }
      setTimeout(() => {
        hears(session, said)
        answer(session, isAnswer(said) ? 'Thank you. I write it down and go on.' : `You wrote: ${said}\n\nI look at it now, and say here what I find.`)
      }, 150)
      return {}
    },
    'claudeHome.transcript': ({ sessionId, cursor, back }): Answer<typeof claudeHomeTranscript> => {
      const { file } = chatOf(String(sessionId))
      // The place of an event in the file: what stands before it, in letters.
      let size = 0
      const ends = file.map((event) => (size += JSON.stringify(event).length + 1))
      const fileId = '1'
      if (back !== undefined) {
        const { bytes, before } = back as { bytes: number; before?: { offset: number } }
        const to = before?.offset ?? size
        const inside = file.map((_, n) => n).filter((n) => ends[n]! <= to && (ends[n - 1] ?? 0) >= to - bytes)
        return { found: true, events: inside.map((n) => file[n]!), cursor: { offset: to, fileId }, reset: false, more: false, earlier: inside.length === 0 ? 0 : (ends[inside[0]! - 1] ?? 0) }
      }
      if (kind === 'leaves') setTimeout(lose, 4_000)
      const from = (cursor as { offset: number } | undefined)?.offset ?? 0
      return { found: true, events: file.filter((_, n) => ends[n]! > from), cursor: { offset: size, fileId }, reset: false, more: false }
    },
    'sessions.resume': ({ projectId, sessionId }): SessionNodeView => {
      const session = String(sessionId)
      const nodeId = `again-${session}`
      const at = Date.now()
      const chat: HomeChat = { nodeId, sessionId: session, sdkSessionId: session, kind: 'session', title: 'The basket keeps its goods', state: 'idle', at, now: null, tasks: 0 }
      setTimeout(() => list(String(projectId), (project) => ({ ...project, live: [chat, ...project.live] })), 400)
      return { projectId: String(projectId), nodeId, vendor: 'claude', sessionId: session, sdkSessionId: session, state: 'idle', error: null, cwd: '/Users/user/work', model: null, version: 1 }
    },
  }
}
