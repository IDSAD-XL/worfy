// The round of questions a Session waits with (src/main/asks/session-polls.ts, worfy-live-blocks ticket 06): what its events
// leave of it, and what its transcript says of it. That main and the chat give one answer is checked against the reader the
// chat has, over the same events.
import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { roundsAsked, pollAfter, SessionPolls, showsPoll, type PollFold } from '../../src/main/asks/session-polls'
import type { AgentEvent } from '../../src/shared/agent/events'
import { answerText } from '../../src/shared/polls/answer'
import { pollReader } from '../../src/shared/polls/read-polls'
import { mainThreadEvents, parseTranscriptLines } from '../../src/shared/transcript/parse'
import { good, near, SKILL_ROUND } from '../poll-samples'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

type Text = Extract<AgentEvent, { type: 'text' }>

const T0 = Date.parse('2026-12-30T10:00:00Z')
const says = (text: string, messageId = 'm1', extra: Partial<Text> = {}): Text => ({ type: 'text', text, messageId, parentToolUseId: null, synthetic: false, ...extra })
const prompt = (text: string, extra: object = {}): AgentEvent => ({ type: 'prompt', text, ...extra })
const ended = (extra: object = {}): AgentEvent => ({ type: 'result', subtype: 'success', isError: false, error: null, text: null, at: T0, ...extra }) as unknown as AgentEvent
const SKILL: AgentEvent = { type: 'tool_use', id: 't1', name: 'Skill', input: { skill: 'worfy:grilling' }, parentToolUseId: null }
const QUESTIONS = [
  { n: 1, title: 'Storage' },
  { n: 2, title: 'Retries' },
]
const NEXT = SKILL_ROUND.replace('Storage', 'Price').replace('Q1', 'Q3').replace('Q2', 'Q4')
/** The buttons' answer to SKILL_ROUND. */
const ANSWER = answerText(QUESTIONS.map((each) => ({ ...each, given: { kind: 'yes' as const } })))
const after = (...events: AgentEvent[]): PollFold => events.reduce<PollFold>((fold, event) => pollAfter(fold, event, T0 + 1), { asked: [], called: false })
/** The rounds the person said nothing to. */
const titles = ({ asked }: PollFold): string[] => asked.filter(({ settled }) => !settled).map(({ questions }) => questions.map(({ title }) => title).join(', '))

describe('what the events of a Session leave of a round', () => {
  it('its titles and the end of its turn', () => {
    expect(after(prompt('grill me'), SKILL, says(SKILL_ROUND), ended())).toEqual({ asked: [{ questions: QUESTIONS, messageId: 'm1', turnEndedAt: T0, settled: false }], called: true })
    expect(after(says(SKILL_ROUND)).asked[0]?.turnEndedAt).toBeNull()
  })

  it.each<[string, AgentEvent[]]>([
    ['words of the person', [says(SKILL_ROUND), ended(), prompt('S3, and three times')]],
    ['the answers of the person', [says(SKILL_ROUND), ended(), prompt(ANSWER)]],
    ['answers of the buttons that read for no round of it', [says(SKILL_ROUND), ended(), prompt(ANSWER.replace('Storage', 'Other'))]],
    ['a message that waited over a restart', [says(SKILL_ROUND), ended(), prompt('S3', { own: true, waited: true })]],
    ['an answer to the later of two', [says(SKILL_ROUND), ended(), says(NEXT, 'm2'), prompt(ANSWER.replace('Q1. Storage', 'Q3. Price').replace('Q2.', 'Q4.'))]],
    ['a round of a Subagent', [says(SKILL_ROUND, 'm1', { parentToolUseId: 'toolu_1' }), ended()]],
    ['a round still being written', [says(SKILL_ROUND, ''), ended()]],
    ['a round in a code block', [says(`\`\`\`\n${SKILL_ROUND}\n\`\`\``), ended()]],
  ])('no round after %s', (_what, events) => {
    expect(titles(after(...events))).toEqual([])
  })

  it.each<[string, AgentEvent[]]>([
    ['a command, which is no answer', [prompt('/compact')]],
    ["worfy's own word", [prompt('worfy goes on with the work', { own: true })]],
    ['the end of the same message', [says('Answer in any form.')]],
    ['a later message of the agent, in a later turn', [ended(), says('I looked further, nothing is new.', 'm2'), ended({ at: T0 + 9 })]],
    ['a stop of its own turn', [ended({ interrupted: true })]],
    ['an error of its own turn', [ended({ isError: true, error: 'boom' })]],
    ['the end of the process in its own turn, which tells no result', [{ type: 'state', state: 'error', error: 'gone', at: T0 }]],
    ['a later turn that failed', [ended(), ended({ isError: true, error: 'boom', at: T0 + 9 })]],
  ])('it stays after %s, with the end of the turn that asked', (what, events) => {
    const fold = after(says(SKILL_ROUND), ...events)
    expect(titles(fold)).toEqual(['Storage, Retries'])
    expect(fold.asked[0]!.turnEndedAt).toBe(events.some(({ type }) => type === 'result' || type === 'state') ? T0 : null)
    expect(what).not.toBe('')
  })

  it('a later round waits for the end of its own turn; the answer to the earlier one leaves it', () => {
    const both = after(says(SKILL_ROUND), ended(), says(NEXT, 'm2'))
    expect(both.asked.map(({ turnEndedAt }) => turnEndedAt)).toEqual([T0, null])
    expect(titles(pollAfter(both, prompt(ANSWER), T0))).toEqual(['Price, Retries'])
  })

  it('a round answered in words stays known, for an answer of the buttons that comes after a newer one; not every round of a long Session', () => {
    expect(titles(after(says(SKILL_ROUND), prompt('What is Q2?'), says(NEXT, 'm2'), prompt(ANSWER)))).toEqual(['Price, Retries'])
    expect(after(...Array.from({ length: 50 }, (_, n) => says(SKILL_ROUND, `m${n}`))).asked.map(({ messageId }) => messageId)).toEqual(Array.from({ length: 20 }, (_, n) => `m${n + 30}`))
  })

  it('the text is not kept, however long: the titles and a time', () => {
    const long = `${'What I read. '.repeat(5000)}\n\n${SKILL_ROUND}\n\n---\n\n${'More of it. '.repeat(5000)}`
    const fold = after(prompt(long), SKILL, says(long), ended())
    expect(titles(fold)).toEqual(['Storage, Retries'])
    expect(JSON.stringify(fold).length).toBeLessThan(200)
    // A Session that asks nothing leaves nothing.
    const nothing: PollFold = { asked: [], called: false }
    expect([prompt(long), says('Done.'), ended()].reduce((kept, event) => pollAfter(kept, event, T0), nothing)).toBe(nothing)
  })
})

describe('a history that could not be read, as when Codex gives no answer (worfy-live-blocks ticket 07)', () => {
  const REST = 60_000
  beforeEach(() => void vi.useFakeTimers({ now: T0 }))
  afterEach(() => void vi.useRealTimers())

  /** The rounds of Sessions over a history that is refused until `heals`; a change looks at once, as the build of the hub does. */
  function refusing() {
    let id = 's'
    let gives: AgentEvent[] | null = null
    const counted = { reads: 0, changes: 0 }
    const polls = new SessionPolls({
      history: () => ({ restMs: REST, transcript: () => ((counted.reads += 1), gives === null ? Promise.reject(new Error('no answer')) : Promise.resolve(gives)) }),
      changed: () => {
        counted.changes += 1
        polls.see(id, false)
      },
      now: () => Date.now(),
      log: () => undefined,
    })
    const pass = (by: number): Promise<unknown> => vi.advanceTimersByTimeAsync(by)
    const see = async (): Promise<number> => {
      polls.see(id, false)
      await pass(0)
      return counted.reads
    }
    return { polls, counted, pass, see, heals: (events: AgentEvent[]) => (gives = events), renamed: (to: string) => polls.hear((id = to), { type: 'renamed', from: 's' } as AgentEvent) }
  }

  it('is left alone for its rest, then looked at once more by itself, and after that only with the next event', async () => {
    const h = refusing()
    expect(await h.see()).toBe(1)
    await h.pass(REST - 1)
    expect(await h.see()).toBe(1)
    await h.pass(1)
    expect(h.counted).toEqual({ reads: 2, changes: 1 })
    await h.pass(10 * REST)
    expect(h.counted).toEqual({ reads: 2, changes: 1 })
    expect(await h.see()).toBe(3)
  })

  it('gives its round to that look; the next refusal has one of its own', async () => {
    const h = refusing()
    await h.see()
    h.heals([SKILL, says(SKILL_ROUND)])
    await h.pass(REST)
    expect(h.polls.of('s', [])?.questions).toEqual(QUESTIONS)
    const lost = refusing()
    lost.polls.hear('s', SKILL)
    for (const [n, text] of [SKILL_ROUND, NEXT].entries()) {
      const { reads } = lost.counted
      lost.polls.hear('s', says(text, `m${n}`))
      await lost.pass(REST - 1)
      expect(lost.counted.reads).toBe(reads + 1)
      await lost.pass(1)
      expect(lost.counted.reads).toBe(reads + 2)
    }
  })

  it('is looked at under the new id of its Session', async () => {
    const h = refusing()
    await h.see()
    h.renamed('t')
    expect(await h.see()).toBe(1)
    h.heals([SKILL, says(SKILL_ROUND)])
    await h.pass(REST)
    expect(h.polls.of('t', [])?.questions).toEqual(QUESTIONS)
  })

  it.each<[string, (polls: SessionPolls) => unknown]>([
    ['the Session ended', (polls) => polls.hear('s', { type: 'state', state: 'closed', error: null } as unknown as AgentEvent)],
    ['nobody listens any more', (polls) => polls.clear()],
  ])('is not looked at once %s; the rest is forgotten too', async (_what, ends) => {
    const h = refusing()
    await h.see()
    ends(h.polls)
    expect(vi.getTimerCount()).toBe(0)
    expect(await h.see()).toBe(2)
  })
})

// The histories are random and the same in every run: the seed is the number of the history.
describe('the round of a Session and the open poll of its chat', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'worfy-session-polls-'))
  })
  afterEach(() => removeTestTree(dir))

  it('a late answer to an earlier round, heard before the transcript was looked at, leaves the newer round of it (worfy-polish ticket 605)', async () => {
    const path = join(dir, 'late.jsonl')
    const line = (n: number, type: 'user' | 'assistant', message: object): string => `${JSON.stringify({ type, uuid: `u${n}`, isSidechain: false, timestamp: new Date(T0 + n * 1000).toISOString(), message: { role: type, ...message } })}\n`
    const asked = (n: number, text: string): string => line(n, 'assistant', { id: `m${n}`, content: [{ type: 'text', text }] })
    const NEWER = answerText([{ n: 3, title: 'Price', given: { kind: 'yes' } }, { n: 4, title: 'Retries', given: { kind: 'yes' } }])
    writeFileSync(path, [line(1, 'assistant', { id: 'm0', content: [{ type: 'tool_use', id: 't1', name: 'Skill', input: { skill: 'worfy:grilling' } }] }), asked(2, SKILL_ROUND), asked(3, NEXT)].join(''))
    const left = async (said: string): Promise<string[] | undefined> => {
      const changed = vi.fn()
      const session = new SessionPolls({ history: () => ({ transcript: async () => path }), changed, now: () => T0, log: (message, error) => expect.unreachable(`${message}: ${String(error)}`) })
      session.hear('s', prompt(said))
      session.see('s', true)
      // Words settle every round there is, so nothing is looked at.
      if (said !== 'In my own words') await vi.waitFor(() => expect(changed).toHaveBeenCalled(), { timeout: ms(10_000) })
      return session.of('s', [])?.questions.map(({ title }) => title)
    }
    expect(await left(ANSWER)).toEqual(['Price', 'Retries'])
    // The file does not have the answer yet: it counts all the same.
    expect(await left(NEWER)).toBeUndefined()
    expect(await left('In my own words')).toBeUndefined()
  })

  it('are one, whatever is asked, answered and read, before worfy hears the Session and while its transcript is read', async () => {
    let opens = 0
    for (let seed = 1; seed <= 300; seed += 1) {
      let last = seed
      const random = (below: number): number => {
        last = (last * 1103515245 + 12345) % 2147483648
        return Math.floor((last / 2147483648) * below)
      }
      const path = join(dir, `${seed}.jsonl`)
      let clock = T0
      const write = (type: 'user' | 'assistant', message: object): void =>
        appendFileSync(path, `${JSON.stringify({ type, uuid: `u${(clock += 1000)}`, isSidechain: false, timestamp: new Date(clock).toISOString(), message: { role: type, ...message } })}\n`)
      let release: () => void = () => undefined
      const readable = new Promise<void>((resolve) => (release = resolve))
      const session = new SessionPolls({ history: () => ({ transcript: async () => (await readable, path) }), changed: () => undefined, now: () => clock, log: (message, error) => expect.unreachable(`${message}: ${String(error)}`) })
      const chat: AgentEvent[] = []
      const reader = pollReader()
      const trail: string[] = []
      let id = 's'
      // The first steps are written before worfy hears the Session, the next while its transcript is read.
      const heardFrom = random(5)
      const readFrom = heardFrom + random(4)
      const rounds: { n: number; title: string }[][] = []
      const tell = (event: AgentEvent, row = event): void => {
        if (trail.length > heardFrom) session.hear(id, event)
        chat.push(row)
      }
      const say = (text: string, own?: true): void => {
        write('user', { content: text })
        // Before worfy hears it, nothing tells its own words from the person's.
        const more = own === true && trail.length > heardFrom ? { own } : {}
        tell(prompt(text, { ...more, at: clock }), { type: 'notice', kind: 'user', text, ...more })
      }
      write('assistant', { id: 'm0', content: [{ type: 'tool_use', id: 't1', name: 'Skill', input: { skill: 'worfy:grilling' } }] })
      tell(SKILL)
      for (let step = 0; step <= readFrom + 4; step += 1) {
        if (step === heardFrom) session.see(id, false)
        if (step === readFrom) release()
        const what = random(11)
        const round = rounds[random(rounds.length)]
        const textOf = (asked: readonly { n: number; title: string }[]): string => asked.map(({ n, title }) => `❓ **Q${n}** - **${title}**: What of it?\n\n➡️ Yes.`).join('\n\n---\n\n')
        trail.push(`${what}`)
        if (what < 3) {
          const asked = (random(5) === 0 ? round : undefined) ?? Array.from({ length: 1 + random(2) }, (_, at) => ({ n: rounds.length + at, title: ['Storage', 'Retries', 'Price', 'Owner'][random(4)]! }))
          rounds.push(asked)
          const text = textOf(asked)
          write('assistant', { id: `m${step}x`, content: [{ type: 'text', text }] })
          tell(says(text, `m${step}x`))
        } else if (what < 5 && round !== undefined) say(answerText(round.map((each) => ({ ...each, given: { kind: 'yes' as const } }))))
        else if (what === 5) say('In my own words')
        else if (what === 6) say(`worfy goes on, ${step}`, true)
        else if (what === 7) say('/compact')
        else if (what === 8) session.hear(id, ended({ at: clock }))
        else if (what === 9 && step >= heardFrom) session.hear((id += 'x'), { type: 'renamed', from: id.slice(0, -1) } as AgentEvent)
        else if (what === 10) {
          // Read from a file: asked with these words later, it is a copy.
          const inFile = [{ n: rounds.length, title: 'Limits' }]
          rounds.push(inFile)
          write('user', { content: [{ type: 'tool_result', tool_use_id: 't2', content: textOf(inFile) }] })
          tell({ type: 'tool_result', toolUseId: 't2', content: textOf(inFile), isError: false, parentToolUseId: null } as unknown as AgentEvent)
        }
        if (step < readFrom) continue
        const open = [...reader(chat, true).values()].findLast(({ state }) => state.kind === 'open')
        if (open !== undefined) opens += 1
        const titlesOf = (questions: readonly { n: number; title: string }[] | undefined): string => (questions ?? []).map(({ n, title }) => `${n} ${title}`).join()
        await vi.waitFor(() => expect(titlesOf(session.of(id, [])?.questions), `history ${seed}: ${trail.join(' ')}`).toBe(titlesOf(open?.round.questions)), { timeout: ms(1_000), interval: 1 })
      }
    }
    expect(opens).toBeGreaterThan(300)
  }, ms(60_000))
})

describe('what the transcript of a Session says of a round', () => {
  let dir: string
  let path: string
  let uuid = 0
  const line = (type: 'user' | 'assistant', message: object, extra: object = {}): string => `${JSON.stringify({ type, uuid: `u${++uuid}`, isSidechain: false, timestamp: new Date(T0 + uuid * 1000).toISOString(), message: { role: type, ...message }, ...extra })}\n`
  const person = (text: string): string => line('user', { content: text })
  const wrote = (text: string, id = 'm1'): string => line('assistant', { id, content: [{ type: 'text', text }] })
  const skill = (): string => line('assistant', { id: 'm0', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Skill', input: { skill: 'worfy:grilling' } }] })
  const read = (content: string): string => line('user', { content: [{ type: 'tool_result', tool_use_id: 'toolu_2', content }] })
  const report = (n = 1): string => person(`<task-notification><task-id>t-${n}</task-id><status>completed</status><summary>Agent ${n}</summary></task-notification>`)
  const NOW = T0 + 3_600_000
  const at = (text: string): number => Date.parse((JSON.parse(text) as { timestamp: string }).timestamp)
  const write = (...lines: string[]): string => {
    writeFileSync(path, lines.join(''))
    return path
  }
  /** The rounds of a Session at rest over these lines, by the titles of their questions. */
  const found = async (...lines: string[]): Promise<string[]> => titles({ asked: await roundsAsked(write(...lines), NOW, false), called: true })

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'worfy-session-polls-'))
    path = join(dir, 'session.jsonl')
  })
  afterEach(() => removeTestTree(dir))

  it('a round is a poll once the skill was called, in the file or as worfy heard', async () => {
    expect(await showsPoll(write(person('grill me'), skill()), says(SKILL_ROUND), false)).toBe(true)
    expect(await showsPoll(write(person('grill me')), says(SKILL_ROUND), true)).toBe(true)
    expect(await showsPoll(write(person('grill me')), says(SKILL_ROUND), false)).toBe(false)
    expect(await showsPoll(null, says(SKILL_ROUND), true)).toBe(true)
    expect(await showsPoll(join(dir, 'missing.jsonl'), says(SKILL_ROUND), false)).toBe(false)
  })

  it('a round the Session read before is none, a megabyte back too', async () => {
    const filler = Array.from({ length: 300 }, () => read('x'.repeat(8000)))
    expect(await showsPoll(write(skill(), read(`# Notes\n\n${SKILL_ROUND}`), ...filler), says(SKILL_ROUND), true)).toBe(false)
    expect(await showsPoll(write(skill(), ...filler, read(`# Notes\n\n${SKILL_ROUND}`)), says(SKILL_ROUND), true)).toBe(false)
    expect(await showsPoll(write(skill(), ...filler), says(SKILL_ROUND), true)).toBe(true)
  })

  it('the message may be in the file already', async () => {
    expect(await showsPoll(write(skill(), wrote(SKILL_ROUND)), says(SKILL_ROUND), true)).toBe(true)
  })

  it('answers as the reader of the chat does, for every sample, with or without words of the person after it', async () => {
    const samples = [...good.map(({ text }) => ({ text, foreign: [] as string[], called: true })), ...near.map(({ text, foreign = [], skillCalled = true }) => ({ text, foreign, called: skillCalled }))]
    let shown = 0
    for (const { text, foreign, called } of samples) {
      for (const rest of [[], [report(), wrote('One more thing is done.', 'm2')], [person('S3, three times')], [person('/compact')]]) {
        const lines = [person('grill me'), ...(called ? [skill()] : []), ...foreign.map(read), wrote(text), ...rest]
        const chat = pollReader()(mainThreadEvents(parseTranscriptLines(lines.map((each) => each.trimEnd()))), true)
        const rounds = await found(...lines)
        expect(rounds.length > 0, text).toBe([...chat.values()].some(({ state }) => state.kind === 'open'))
        if (rounds.length > 0) shown += 1
      }
    }
    expect(shown).toBe(good.length * 3)
  })

  it('a round stands under later messages and turns, with the end of the turn that asked it', async () => {
    const asked = wrote(SKILL_ROUND)
    const end = wrote('Answer in any form.')
    expect(await roundsAsked(write(skill(), asked, end, report(1), wrote('Agent 1 is done.', 'm2'), read('a file'), wrote('So is agent 2.', 'm3')), NOW, false)).toEqual([{ questions: QUESTIONS, messageId: 'm1', turnEndedAt: at(end), settled: false }])
    // Text Claude Code puts into a turn, as the body of a skill, begins none.
    const meta = line('user', { content: 'The body of a skill' }, { isMeta: true })
    const later = wrote('Loaded.', 'm2')
    expect((await roundsAsked(write(skill(), asked, meta, later), NOW, false))[0]!.turnEndedAt).toBe(at(later))
  })

  it('a round of the turn that goes on has no end yet; one of a turn before has', async () => {
    const asked = wrote(SKILL_ROUND)
    expect((await roundsAsked(write(skill(), asked), NOW, true)).map(({ turnEndedAt }) => turnEndedAt)).toEqual([null])
    expect((await roundsAsked(write(skill(), asked, report()), NOW, true)).map(({ turnEndedAt }) => turnEndedAt)).toEqual([at(asked)])
  })

  it('no round once the person said something, in words, by the buttons or into a turn; the mark of a stop is nothing said', async () => {
    const asked = [skill(), wrote(SKILL_ROUND)]
    expect(await found(...asked, person('S3'), wrote('Good.', 'm2'))).toEqual([])
    expect(await found(...asked, person(ANSWER))).toEqual([])
    expect(await found(...asked, line('user', {}, { type: 'attachment', message: undefined, attachment: { type: 'queued_command', commandMode: 'prompt', prompt: 'S3' } }))).toEqual([])
    expect(await found(...asked, person('[Request interrupted by user]'))).toEqual(['Storage, Retries'])
    expect(await found(person('hello'))).toEqual([])
    expect(await roundsAsked(join(dir, 'missing.jsonl'), NOW, false)).toEqual([])
  })

  it('of two rounds nobody answered the later is the last; a copy after an open one hides nothing', async () => {
    expect(await found(skill(), wrote(SKILL_ROUND), wrote(NEXT, 'm2'))).toEqual(['Storage, Retries', 'Price, Retries'])
    expect(await found(skill(), wrote(SKILL_ROUND), wrote(NEXT, 'm2'), person(ANSWER))).toEqual(['Price, Retries'])
    expect(await found(skill(), read(`# Notes\n\n${NEXT}`), wrote(SKILL_ROUND), wrote(NEXT, 'm2'))).toEqual(['Storage, Retries'])
  })

  const filler = (bytes: number): string[] => Array.from({ length: Math.ceil(bytes / 64_000) }, (_, n) => read(`${n} ${'x '.repeat(32_000)}`))

  it('a round megabytes above the last message is found; one above all that is searched is not, and then the file is not read whole', async () => {
    expect(await found(skill(), wrote(SKILL_ROUND), ...filler(3_500_000))).toEqual(['Storage, Retries'])
    expect(await found(skill(), wrote(SKILL_ROUND), ...filler(8_900_000))).toEqual([])
  })

  it('what stands far above counts: a copy read before the round, and the round an answer of the buttons leaves open', async () => {
    expect(await found(read(`# Notes\n\n${SKILL_ROUND}`), ...filler(1_000_000), skill(), wrote(SKILL_ROUND))).toEqual([])
    expect(await found(skill(), wrote(SKILL_ROUND), wrote(NEXT, 'm2'), ...filler(1_000_000), person(ANSWER))).toEqual(['Price, Retries'])
  })

  it("the words worfy sent itself fold nothing; the same words of an earlier run read as the person's, as they do in the chat", async () => {
    const word = 'worfy updated to 2.0.0; continue photos.'
    const sent = person(word)
    const file = write(skill(), wrote(SKILL_ROUND), sent)
    const told = async (after: number) => titles({ asked: await roundsAsked(file, NOW, false, [{ text: `${word}\n`, at: at(sent) + after }]), called: true })
    expect(await told(1_000)).toEqual(['Storage, Retries'])
    expect(await told(60_000)).toEqual([])
    expect(await found(skill(), wrote(SKILL_ROUND), sent)).toEqual([])
  })

  it('a history that comes as events, as that of Codex, says what the same history in a file does (worfy-live-blocks ticket 07)', async () => {
    const word = 'worfy updated to 2.0.0; continue photos.'
    const histories = [
      [skill(), wrote(SKILL_ROUND), wrote('Answer in any form.')],
      [skill(), wrote(SKILL_ROUND), person('/compact'), wrote('It is short now.', 'm2')],
      [skill(), wrote(SKILL_ROUND), person('S3'), wrote(NEXT, 'm2')],
      [skill(), wrote(SKILL_ROUND), person(word), wrote('On it.', 'm2')],
      [skill(), read(`# Notes\n\n${SKILL_ROUND}`), wrote(SKILL_ROUND)],
      [wrote(SKILL_ROUND)],
    ]
    const counts: number[] = []
    for (const lines of histories) {
      const events = mainThreadEvents(parseTranscriptLines(lines.map((each) => each.trimEnd())))
      const own = [{ text: word, at: NOW }, { text: word, at: T0 }]
      for (const turnGoesOn of [false, true]) {
        const rounds = await roundsAsked(events, NOW, turnGoesOn, own)
        expect(rounds).toEqual(await roundsAsked(write(...lines), NOW, turnGoesOn, own))
        counts.push(titles({ asked: rounds, called: true }).length)
      }
      const last = events.findLast((event) => event.type === 'text') as Text
      expect(await showsPoll(events, last, false)).toBe(await showsPoll(write(...lines), last, false))
    }
    expect(counts).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0])
  })
})
