// The model of a turn (worfy-agent-turn ticket 01, src/shared/agent-turn/model.ts): from a person's message
// to the next one, its sections (the turns of Claude Code inside it), its calls with their start and end,
// the calls of one answer of the model, the parallel calls, the retries, the Subagents and the compactions.
// One pure function for a live Session's events and a transcript file's. The fixtures in
// test/fixtures/agent-turn/ are written by hand in the shape of real transcripts and live events.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { agentTurns, mainArgument, type AgentTurn, type TurnSection } from '../../src/shared/agent-turn/model'
import { turnEventsOf } from '../../src/shared/agent-turn/transcript'
import { agentEvent, type AgentEvent } from '../../src/shared/agent/events'
import { compactedText } from '../../src/shared/vendors/claude/events'
import { forkableEvents, parseTranscriptLines } from '../../src/shared/transcript/parse'

const fixtures = join(import.meta.dirname, '..', 'fixtures', 'agent-turn')

/** The turns of a transcript file of the fixtures, as the worker of the index will read them. */
const turnsOfFile = (name: string): AgentTurn[] =>
  agentTurns(turnEventsOf(parseTranscriptLines(readFileSync(join(fixtures, name), 'utf8').split('\n').filter((line) => line.length > 0))))

/** The events of a JSON fixture, each inside the schema of a live Session's events. */
const eventsOf = (name: string): AgentEvent[] => (JSON.parse(readFileSync(join(fixtures, name), 'utf8')) as unknown[]).map((each) => agentEvent.parse(each))

const ids = (section: TurnSection | undefined): string[] => section?.calls.map((call) => call.id) ?? []
const ms = (iso: string): number => Date.parse(iso)

/** A live turn of Claude Code starts with `init`… */
const init = (at: number): AgentEvent => ({
  type: 'init',
  sdkSessionId: 'eeeeeeee-0000-4000-8000-000000000005',
  model: 'claude-opus-5-5',
  permissionMode: 'default',
  apiKeySource: 'none',
  cwd: '/repo/example',
  claudeCodeVersion: '2.1.332',
  slashCommands: [],
  at,
})

/** …and ends with `result`. */
const resultAt = (at: number, interrupted = false): AgentEvent => ({
  type: 'result',
  subtype: interrupted ? 'error_during_execution' : 'success',
  isError: interrupted,
  error: null,
  text: null,
  costUsd: 0,
  durationMs: at,
  numTurns: 1,
  usage: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
  terminalReason: null,
  interrupted,
  at,
})

describe('the turn: from a message of the person to the next one', () => {
  it('a background Subagent report starts a section of the turn, a person\'s message starts the next turn', () => {
    const turns = turnsOfFile('report-sections.jsonl')
    expect(turns.map((turn) => turn.prompt)).toEqual(['Map the parser.', 'Now the tests.'])
    expect(turns.map((turn) => turn.start)).toEqual([ms('2026-12-01T10:00:00.000Z'), ms('2026-12-01T10:02:00.000Z')])
    const [first, second] = turns
    expect(first?.sections.map((section) => section.origin)).toEqual([
      { kind: 'human' },
      { kind: 'report', taskId: 'a00000000000r0001', toolUseId: 'toolu_r_agent1' },
    ])
    expect(ids(first?.sections[0])).toEqual(['toolu_r_agent1', 'toolu_r_agent2'])
    expect(ids(first?.sections[1])).toEqual(['toolu_r_read1'])
    expect(first?.sections[1]?.start).toBe(ms('2026-12-01T10:01:00.000Z'))
    expect(first?.end).toBe(ms('2026-12-01T10:01:04.000Z'))
    expect(second?.sections.map((section) => section.origin.kind)).toEqual(['human', 'report'])
  })

  it('background tasks ended between two turns are no section of the turn; an interrupted turn of the agent is one', () => {
    const ended: AgentEvent = { ...(resultAt(30, true) as Extract<AgentEvent, { type: 'result' }>), beforeAgent: true }
    const [turn] = agentTurns([init(10), resultAt(20), ended])
    expect(turn?.sections.map((section) => section.result?.interrupted)).toEqual([false])
    const [cut] = agentTurns([init(10), resultAt(20), init(25), resultAt(30, true)])
    expect(cut?.sections.map((section) => section.result?.interrupted)).toEqual([false, true])
  })

  it('a Subagent that reports after the next message belongs to the turn that started it, marked after its end', () => {
    const [first, second] = turnsOfFile('report-sections.jsonl')
    expect(first?.subagents).toEqual([
      {
        taskId: 'a00000000000r0001',
        toolUseId: 'toolu_r_agent1',
        description: 'Map the parser',
        subagentType: 'Explore',
        background: true,
        start: ms('2026-12-01T10:00:02.100Z'),
        end: ms('2026-12-01T10:01:00.000Z'),
        status: 'completed',
        afterTurnEnd: false,
      },
      {
        taskId: 'a00000000000r0002',
        toolUseId: 'toolu_r_agent2',
        description: 'Map the tests',
        subagentType: 'Explore',
        background: true,
        start: ms('2026-12-01T10:00:04.100Z'),
        end: ms('2026-12-01T10:03:00.000Z'),
        status: 'completed',
        afterTurnEnd: true,
      },
    ])
    // Its report still starts a section where it came: in the next turn.
    expect(second?.subagents).toEqual([])
    expect(second?.sections[1]?.origin).toEqual({ kind: 'report', taskId: 'a00000000000r0002', toolUseId: 'toolu_r_agent2' })
  })

  it('the mark of an interrupted turn is no message of the person: it starts no turn', () => {
    const turns = turnsOfFile('retry-compaction.jsonl')
    expect(turns.map((turn) => turn.prompt)).toEqual(['Make the test green.', 'Thanks.'])
  })

  it('a turn with no calls has its one section and no calls', () => {
    const turns = turnsOfFile('retry-compaction.jsonl')
    expect(turns).toHaveLength(2)
    const last = turns[1]
    expect(last?.prompt).toBe('Thanks.')
    expect(last?.sections).toHaveLength(1)
    expect(last?.sections[0]?.calls).toEqual([])
    expect(last?.start).toBe(ms('2026-12-01T12:01:00.000Z'))
    expect(last?.end).toBe(ms('2026-12-01T12:01:02.000Z'))
  })
})

describe('the calls of a section', () => {
  it('each call has its start, its end, its outcome and the answer of the model it came in', () => {
    const [turn] = turnsOfFile('one-answer.jsonl')
    expect(turn?.sections[0]?.calls[0]).toEqual({
      id: 'toolu_o_seq1',
      name: 'Read',
      input: { file_path: '/repo/example/src/a.ts' },
      argument: '/repo/example/src/a.ts',
      messageId: 'msg_o1',
      start: ms('2026-12-01T11:00:01.000Z'),
      end: ms('2026-12-01T11:00:01.300Z'),
      isError: false,
      resultLine: '1\texport const a = 1',
    })
  })

  it('two calls of one answer, one after the other, are one answer and not parallel', () => {
    const section = turnsOfFile('one-answer.jsonl')[0]?.sections[0]
    expect(section?.responses).toEqual([
      { messageId: 'msg_o1', calls: ['toolu_o_seq1', 'toolu_o_seq2'] },
      { messageId: 'msg_o2', calls: ['toolu_o_par1', 'toolu_o_par2'] },
    ])
    // Only the calls whose intervals «call → result» overlap are parallel.
    expect(section?.parallel).toEqual([['toolu_o_par1', 'toolu_o_par2']])
  })

  it('calls of different answers whose intervals overlap are parallel; one that starts as another ends is not', () => {
    const call = (id: string, at: number): AgentEvent => ({ type: 'tool_use', id, name: 'Bash', input: { command: id }, messageId: `msg_${id}`, parentToolUseId: null, at })
    const done = (id: string, at: number): AgentEvent => ({ type: 'tool_result', toolUseId: id, content: '', isError: false, parentToolUseId: null, at })
    const [turn] = agentTurns([
      { type: 'notice', kind: 'user', text: 'Go.', at: 0 },
      call('a', 10),
      call('b', 20),
      done('a', 30),
      call('c', 40),
      done('b', 50),
      done('c', 60),
      call('d', 60),
      done('d', 70),
    ])
    // a overlaps b, b overlaps c: one group of three; d starts when c ends.
    expect(turn?.sections[0]?.parallel).toEqual([['a', 'b', 'c']])
  })

  it('a live call still running is open to now: a call that started and returned meanwhile is parallel to it', () => {
    const [turn] = agentTurns([
      { type: 'prompt', text: 'Go.', at: 0 },
      init(1),
      { type: 'tool_use', id: 'A', name: 'Bash', input: { command: 'pnpm build' }, parentToolUseId: null, at: 10 },
      { type: 'tool_use', id: 'B', name: 'Read', input: { file_path: '/repo/example/a.ts' }, parentToolUseId: null, at: 11 },
      { type: 'tool_result', toolUseId: 'B', content: '', isError: false, parentToolUseId: null, at: 12 },
    ])
    expect(turn?.sections[0]?.calls.map((call) => [call.id, call.end])).toEqual([
      ['A', null],
      ['B', 12],
    ])
    expect(turn?.sections[0]?.parallel).toEqual([['A', 'B']])
  })

  it('an interrupted call with no result is open to the end of its section, not past it', () => {
    const [turn] = agentTurns([
      { type: 'prompt', text: 'Go.', at: 0 },
      init(1),
      { type: 'tool_use', id: 'A', name: 'Bash', input: { command: 'pnpm build' }, parentToolUseId: null, at: 10 },
      { type: 'tool_use', id: 'B', name: 'Read', input: { file_path: '/repo/example/a.ts' }, parentToolUseId: null, at: 20 },
      { type: 'tool_result', toolUseId: 'B', content: '', isError: false, parentToolUseId: null, at: 25 },
      resultAt(30, true),
      { type: 'tool_use', id: 'C', name: 'Read', input: { file_path: '/repo/example/b.ts' }, parentToolUseId: null, at: 40 },
      { type: 'tool_result', toolUseId: 'C', content: '', isError: false, parentToolUseId: null, at: 45 },
    ])
    expect(turn?.sections.map((section) => section.calls.map((call) => [call.id, call.end, call.isError]))).toEqual([
      [
        ['A', null, null],
        ['B', 25, false],
      ],
      [['C', 45, false]],
    ])
    expect(turn?.sections[0]?.result?.interrupted).toBe(true)
    expect(turn?.sections.map((section) => section.parallel)).toEqual([[['A', 'B']], []])
  })

  it('the same tool with the same main argument right after an error is a retry: three runs of one test', () => {
    const section = turnsOfFile('retry-compaction.jsonl')[0]?.sections[0]
    expect(section?.retries).toEqual([['toolu_t_run1', 'toolu_t_run2', 'toolu_t_run3']])
    expect(section?.calls.map((call) => call.isError)).toEqual([true, true, false, false])
  })

  it('a repeat after a success, another argument or another tool is no retry', () => {
    const call = (id: string, name: string, input: unknown, at: number): AgentEvent => ({ type: 'tool_use', id, name, input, parentToolUseId: null, at })
    const failed = (id: string, at: number): AgentEvent => ({ type: 'tool_result', toolUseId: id, content: 'Exit code 1', isError: true, parentToolUseId: null, at })
    const [turn] = agentTurns([
      { type: 'notice', kind: 'user', text: 'Go.', at: 0 },
      call('a', 'Bash', { command: 'pnpm lint' }, 1),
      failed('a', 2),
      call('b', 'Bash', { command: 'pnpm typecheck' }, 3),
      failed('b', 4),
      call('c', 'Read', { file_path: 'pnpm typecheck' }, 5),
      failed('c', 6),
    ])
    expect(turn?.sections[0]?.retries).toEqual([])
  })

  it('names the main argument of a call: command, file, pattern, address; else the whole input', () => {
    expect(mainArgument({ command: 'git status', description: 'Status' })).toBe('git status')
    expect(mainArgument({ file_path: '/repo/example/a.ts', offset: 1 })).toBe('/repo/example/a.ts')
    expect(mainArgument({ pattern: 'turn', path: 'src' })).toBe('turn')
    expect(mainArgument({ url: 'https://example.com/' })).toBe('https://example.com/')
    expect(mainArgument({ todos: [] })).toBe('{"todos":[]}')
    expect(mainArgument(undefined)).toBe('')
  })
})

describe('compaction', () => {
  it('a compaction in a file is a mark of the turn, never the start of a turn', () => {
    const [first] = turnsOfFile('retry-compaction.jsonl')
    expect(first?.compactions).toEqual([{ start: ms('2026-12-01T12:00:30.100Z'), end: ms('2026-12-01T12:00:30.100Z') }])
    expect(first?.sections).toHaveLength(1)
  })

  it('the summary in the events of a window, which has the file as the chat shows it, starts no turn either (worfy-polish ticket 524)', () => {
    const lines = readFileSync(join(fixtures, 'retry-compaction.jsonl'), 'utf8').split('\n').filter((line) => line !== '')
    const events = forkableEvents(parseTranscriptLines(lines))
    expect(events.flatMap((event) => (event.type === 'notice' ? [event.kind] : []))).toEqual(['user', 'user', 'synthetic', 'user'])
    expect(agentTurns(events).map((turn) => turn.prompt)).toEqual(['Make the test green.', 'Thanks.'])
  })

  it('the live line of a compaction is the one the model takes', () => {
    expect(compactedText({ compact_metadata: { trigger: 'auto', pre_tokens: 812_000, post_tokens: 41_000 } })).toMatch(/^Context compacted/)
  })
})

describe('a live Session', () => {
  it('reads the turn of a live Session the same way: the echo of the prompt is no new turn, a report after `result` starts a section', () => {
    const turns = agentTurns(eventsOf('live-claude.json'))
    expect(turns).toHaveLength(1)
    const [turn] = turns
    expect(turn?.prompt).toBe('Plan the change.')
    expect(turn?.sections.map((section) => section.origin)).toEqual([{ kind: 'human' }, { kind: 'report', taskId: 'task_l1', toolUseId: 'toolu_l_agent1' }])
    expect(turn?.sections.map((section) => section.result?.durationMs)).toEqual([2090, 2000])
    expect(turn?.sections.map((section) => section.end)).toEqual([3100, 8100])
    // A Subagent's own steps are not the turn's calls: they come from the list of the store (worfy-agent-activity 05).
    expect(ids(turn?.sections[0])).toEqual(['toolu_l_agent1'])
    expect(ids(turn?.sections[1])).toEqual(['toolu_l_read1'])
    // The Bash task of a Subagent's step is no Subagent, and its end is no report.
    expect(turn?.subagents.map((subagent) => [subagent.taskId, subagent.background, subagent.end])).toEqual([['task_l1', true, 6000]])
    expect(turn?.compactions).toEqual([{ start: 6100, end: 6600 }])
  })

  it('a report that comes while the turn of Claude Code still runs starts no section', () => {
    const result: AgentEvent = {
      type: 'result',
      subtype: 'success',
      isError: false,
      error: null,
      text: null,
      costUsd: 0,
      durationMs: 90,
      numTurns: 1,
      usage: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
      terminalReason: null,
      interrupted: false,
      at: 100,
    }
    const [turn] = agentTurns([
      { type: 'prompt', text: 'Go.', at: 0 },
      { type: 'tool_use', id: 'agent', name: 'Agent', input: {}, parentToolUseId: null, at: 10 },
      { type: 'subagent', phase: 'started', taskId: 'task', toolUseId: 'agent', description: null, subagentType: null, status: null, summary: null, isBackgrounded: true, at: 11 },
      { type: 'tool_result', toolUseId: 'agent', content: '', isError: false, parentToolUseId: null, at: 12 },
      { type: 'tool_use', id: 'long', name: 'Bash', input: { command: 'sleep 60' }, parentToolUseId: null, at: 20 },
      { type: 'subagent', phase: 'finished', taskId: 'task', toolUseId: 'agent', description: null, subagentType: null, status: 'completed', summary: null, at: 50 },
      { type: 'tool_result', toolUseId: 'long', content: '', isError: false, parentToolUseId: null, at: 80 },
      result,
    ])
    expect(turn?.sections).toHaveLength(1)
    expect(turn?.subagents[0]?.end).toBe(50)
  })

  it('a background Bash of the Session itself is no Subagent, live or from a file; its end is a report', () => {
    const call: AgentEvent = { type: 'tool_use', id: 'bash', name: 'Bash', input: { command: 'pnpm build', run_in_background: true }, parentToolUseId: null, at: 10 }
    const launched: AgentEvent = { type: 'tool_result', toolUseId: 'bash', content: 'Command running in background with ID: b1', isError: false, parentToolUseId: null, at: 11 }
    const ended: AgentEvent = { type: 'subagent', phase: 'finished', taskId: 'b1', toolUseId: 'bash', description: null, subagentType: null, status: 'completed', summary: null, at: 50 }
    const live = agentTurns([
      { type: 'prompt', text: 'Build.', at: 0 },
      init(1),
      call,
      { type: 'subagent', phase: 'started', taskId: 'b1', toolUseId: 'bash', description: 'pnpm build', subagentType: null, status: null, summary: null, isBackgrounded: true, taskType: 'local_bash', at: 10 },
      launched,
      resultAt(20),
      ended,
      init(51),
      resultAt(60),
    ])
    // A transcript file has no `started` for it: the tool result names no agent (src/shared/transcript/parse.ts).
    const file = agentTurns([{ type: 'notice', kind: 'user', text: 'Build.', at: 0 }, call, launched, ended])
    for (const [turn] of [live, file]) {
      expect(turn?.subagents).toEqual([])
      expect(turn?.sections.map((section) => section.origin)).toEqual([{ kind: 'human' }, { kind: 'report', taskId: 'b1', toolUseId: 'bash' }])
    }
  })

  it('a foreground Subagent ends with its call and starts no section', () => {
    const [turn] = agentTurns([
      { type: 'notice', kind: 'user', text: 'Review.', at: 0 },
      { type: 'tool_use', id: 'agent', name: 'Agent', input: {}, parentToolUseId: null, at: 10 },
      { type: 'tool_result', toolUseId: 'agent', content: 'REJECTED', isError: false, parentToolUseId: null, at: 90 },
      { type: 'subagent', phase: 'started', taskId: 'sync', toolUseId: 'agent', description: 'verify', subagentType: 'reviewer', status: null, summary: null, at: 90 },
      { type: 'subagent', phase: 'finished', taskId: 'sync', toolUseId: 'agent', description: null, subagentType: null, status: 'completed', summary: null, at: 90 },
      { type: 'text', text: 'It was rejected.', messageId: 'msg', parentToolUseId: null, synthetic: false, at: 95 },
    ])
    expect(turn?.sections).toHaveLength(1)
    expect(turn?.subagents.map((subagent) => [subagent.taskId, subagent.background, subagent.end])).toEqual([['sync', false, 90]])
  })

  it('places the waits of the journal on the call they held, else by their time', () => {
    const turns = agentTurns(eventsOf('live-claude.json'), {
      waits: [
        { start: 7010, end: 7090, toolUseId: 'toolu_l_read1' },
        { start: 2100, end: 2900, toolUseId: null },
        { start: 99_000, end: null, toolUseId: null },
      ],
    })
    expect(turns[0]?.waits).toEqual([
      { start: 7010, end: 7090, toolUseId: 'toolu_l_read1' },
      { start: 2100, end: 2900, toolUseId: null },
      { start: 99_000, end: null, toolUseId: null },
    ])
    expect(turns[0]?.sections[1]?.waits).toEqual([{ start: 7010, end: 7090, toolUseId: 'toolu_l_read1' }])
    expect(turns[0]?.sections[0]?.waits).toEqual([{ start: 2100, end: 2900, toolUseId: null }])
  })

  it('a live turn takes no quiet marks from the pauses between its records, even with a journal and no event `quiet`', () => {
    const minute = 60_000
    const events: AgentEvent[] = [
      { type: 'prompt', text: 'Run the tests.', at: 0 },
      init(1),
      { type: 'tool_use', id: 'bash', name: 'Bash', input: { command: 'pnpm test' }, parentToolUseId: null, at: 10 },
      // 11 minutes with no record of the turn: a file would call it quiet; live, only an event `quiet` says so.
      { type: 'tool_result', toolUseId: 'bash', content: 'ok', isError: false, parentToolUseId: null, at: 10 + 11 * minute },
      resultAt(20 + 11 * minute),
    ]
    const journal = { since: -minute, waits: [], results: [], compacting: [] }
    const [turn] = agentTurns(events, { journal })
    expect(turn?.journal).toBe(true)
    expect(turn?.quiet).toEqual([])
    // The same pause read from a file, with the same journal, is quiet: the test above holds only because the turn is live.
    const [file] = agentTurns(
      events.filter((event) => event.type !== 'init' && event.type !== 'result'),
      { journal },
    )
    expect(file?.quiet).toEqual([{ start: 10, end: 10 + 11 * minute }])
  })

  it('a sleep of the machine inside a quiet stretch is no part of it: the open stretch starts where the last `quiet` says (worfy-polish ticket 425)', () => {
    const minute = 60_000
    const night = 480 * minute
    const events: AgentEvent[] = [
      { type: 'prompt', text: 'Run the tests.', at: 0 },
      init(1),
      { type: 'quiet', quietSince: 2 * minute, at: 12 * minute },
      // The Session moves the last sign of life past the sleep and says so (Session, SLEEP_GAP_MS).
      { type: 'quiet', quietSince: 2 * minute + night, at: 13 * minute + night },
      { type: 'quiet', quietSince: null, at: 27 * minute + night },
      resultAt(28 * minute + night),
    ]
    expect(agentTurns(events.slice(0, 4))[0]?.quiet).toEqual([{ start: 2 * minute + night, end: null }])
    expect(agentTurns(events)[0]?.quiet).toEqual([{ start: 2 * minute + night, end: 27 * minute + night }])
  })
})

// worfy-polish 537: nothing of a turn outlives the process of its Session.
describe('a process that is gone', () => {
  const minute = 60_000
  const prompt: AgentEvent = { type: 'prompt', text: 'Run the tests.', at: 0 }
  const call: AgentEvent = { type: 'tool_use', id: 'bash', name: 'Bash', input: { command: 'pnpm test' }, parentToolUseId: null, at: 10 }
  const state = (of: 'starting' | 'busy' | 'error' | 'closed', at: number): AgentEvent => ({ type: 'state', state: of, error: null, at })
  const callOf = (turns: ReturnType<typeof agentTurns>) => turns[0]?.sections[0]?.calls[0]

  it('the first `starting` of the stream over the history of an older process ends its call at its last record, a later one at once', () => {
    expect(callOf(agentTurns([prompt, call, state('starting', 5 * minute)]))).toMatchObject({ end: 10, isError: null, resultLine: null })
    expect(callOf(agentTurns([prompt, state('busy', 1), call, state('starting', 5 * minute)]))).toMatchObject({ end: 5 * minute, isError: null })
  })

  it.each(['error', 'closed'] as const)('`%s` of the stream ends the call and the Subagent that still run', (of) => {
    const agent: AgentEvent = { type: 'tool_use', id: 'agent', name: 'Agent', input: { description: 'look' }, parentToolUseId: null, at: 11 }
    const started: AgentEvent = { type: 'subagent', phase: 'started', taskId: 'task', toolUseId: 'agent', description: 'look', subagentType: 'Explore', status: null, summary: null, isBackgrounded: true, taskType: 'local_agent', at: 12 }
    const turns = agentTurns([prompt, state('busy', 1), call, agent, started, state(of, minute)])
    expect(callOf(turns)).toMatchObject({ end: minute, isError: null })
    expect(turns[0]?.subagents).toEqual([expect.objectContaining({ end: minute })])
  })

  it('a result that came stays; `busy` ends nothing', () => {
    const answered: AgentEvent = { type: 'tool_result', toolUseId: 'bash', content: 'ok', isError: false, parentToolUseId: null, at: 20 }
    expect(callOf(agentTurns([prompt, call, answered, state('error', minute)]))).toMatchObject({ end: 20, isError: false })
    expect(callOf(agentTurns([prompt, call, state('busy', minute)]))).toMatchObject({ end: null })
  })

  it('in a file the journal says when: at the end told, after a crash at the last record before the next start; a call after it runs', () => {
    const journal = (gone: { from: number; to: number | null; crash: boolean }[]) => ({ since: -minute, waits: [], results: [], compacting: [], gone })
    const said: AgentEvent = { type: 'text', text: 'Still at it.', messageId: 'm', parentToolUseId: null, synthetic: false, at: 40 }
    // The turn went on hours later in the next process: the call ended with the one before, not as that one began.
    const resumed: AgentEvent = { type: 'text', text: 'Going on.', messageId: 'n', parentToolUseId: null, synthetic: false, at: 300 * minute }
    const read = (gone: { from: number; to: number | null; crash: boolean }[]) => callOf(agentTurns([prompt, call, said, resumed], { journal: journal(gone) }))?.end
    expect(read([{ from: 30, to: null, crash: false }])).toBe(30)
    expect(read([{ from: 5, to: 299 * minute, crash: true }])).toBe(40)
    expect(read([{ from: 50, to: 299 * minute, crash: true }])).toBe(50)
    expect(read([{ from: 5, to: 40, crash: true }])).toBe(40)
    expect(read([{ from: 5, to: 39, crash: true }])).toBe(10)
    expect(read([{ from: 5, to: minute, crash: false }])).toBeNull()
    expect(read([{ from: -5, to: 0, crash: true }])).toBeNull()
  })

  it('the time with no process is not quiet', () => {
    const later: AgentEvent = { type: 'text', text: 'Going on.', messageId: 'm', parentToolUseId: null, synthetic: false, at: 30 * minute }
    const journal = { since: -minute, waits: [], results: [], compacting: [] }
    expect(agentTurns([prompt, call, later], { journal })[0]?.quiet).toHaveLength(1)
    expect(agentTurns([prompt, call, later], { journal: { ...journal, gone: [{ from: 10, to: 29 * minute, crash: true }] } })[0]?.quiet).toEqual([])
    // The process that crashed was quiet before it did: that stretch keeps its mark, the one after its last record has none.
    const resumed: AgentEvent = { type: 'text', text: 'Resumed.', messageId: 'n', parentToolUseId: null, synthetic: false, at: 90 * minute }
    expect(agentTurns([prompt, call, later, resumed], { journal: { ...journal, gone: [{ from: 10, to: 89 * minute, crash: true }] } })[0]?.quiet).toEqual([{ start: 10, end: 30 * minute }])
  })

  it('a Session worfy closed and a terminal went on with is quiet there as anywhere', () => {
    const answered: AgentEvent = { type: 'tool_result', toolUseId: 'bash', content: 'ok', isError: false, parentToolUseId: null, at: 20 }
    const late: AgentEvent = { type: 'text', text: 'Stopped.', messageId: 's', parentToolUseId: null, synthetic: false, at: 20 * minute }
    const terminal: AgentEvent[] = [
      { type: 'prompt', text: 'Again.', at: 60 * minute },
      { type: 'tool_use', id: 'again', name: 'Bash', input: { command: 'pnpm test' }, parentToolUseId: null, at: 61 * minute },
      { type: 'tool_result', toolUseId: 'again', content: 'ok', isError: false, parentToolUseId: null, at: 80 * minute },
    ]
    const quietOf = (gone: { from: number; to: number | null; crash: boolean }) =>
      agentTurns([prompt, call, answered, late, ...terminal], { journal: { since: -minute, waits: [], results: [], compacting: [], gone: [gone] } }).map((turn) => turn.quiet)
    const quiet = [{ start: 61 * minute, end: 80 * minute }]
    // Closed at 30 ms: the stretch up to the next turn has no process, and a late record of the turn before does not end it.
    expect(quietOf({ from: 30, to: null, crash: false })).toEqual([[], quiet])
    // worfy took the Session up again later.
    expect(quietOf({ from: 30, to: 100 * minute, crash: false })).toEqual([[], quiet])
    // It took it up within the turn: what came after that has its mark.
    expect(quietOf({ from: 12, to: 15, crash: false })).toEqual([[{ start: 20, end: 20 * minute }], quiet])
  })
})

describe('Codex', () => {
  it('a turn of Codex goes through the same function: one section, its Subagent one lane with no steps', () => {
    const turns = agentTurns(eventsOf('codex-history.json'), { vendor: 'codex' })
    expect(turns.map((turn) => turn.prompt)).toEqual(['Review the branch.', 'Ship it.'])
    const [first] = turns
    // A Subagent of Codex reports when the agent waits for it: that starts no turn of Codex.
    expect(first?.sections).toHaveLength(1)
    expect(ids(first?.sections[0])).toEqual(['item_c1'])
    expect(first?.sections[0]?.responses).toEqual([])
    expect(first?.subagents).toEqual([
      { taskId: 'thread_sub1', toolUseId: 'item_spawn1', description: 'reviewer', subagentType: null, background: true, start: 102000, end: 160000, status: 'completed', afterTurnEnd: false },
    ])
  })

  it('a Subagent whose call named no name has the one its next event gives, while it runs (worfy-polish ticket 601)', () => {
    const task = (description: string | null, at: number): AgentEvent => ({ type: 'subagent', phase: 'started', taskId: 'thr_a', toolUseId: 'thr_a', description, subagentType: null, status: null, summary: null, at })
    const [turn] = agentTurns([{ type: 'prompt', text: 'Do it', at: 1 }, task(null, 2), task('parser', 3)], { vendor: 'codex' })
    expect(turn?.subagents).toMatchObject([{ taskId: 'thr_a', description: 'parser', start: 2, end: null }])
  })
})

describe('events before the first message of the person', () => {
  it('make a turn of their own with no prompt', () => {
    const [turn] = agentTurns([{ type: 'text', text: 'Resumed.', messageId: 'msg', parentToolUseId: null, synthetic: false, at: 5 }])
    expect(turn?.prompt).toBeNull()
    expect(turn?.sections.map((section) => section.origin)).toEqual([{ kind: 'other' }])
  })
})
