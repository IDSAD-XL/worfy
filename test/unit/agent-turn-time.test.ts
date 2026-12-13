// Time on a turn (worfy-agent-turn ticket 07; src/shared/agent-turn/time.ts and the journal in
// src/shared/agent-turn/model.ts): the strip «Where time went» — tools, the model, Subagents, the wait for the person
// and compaction — over a turn, a `git push` whose wait for the person's permission comes from the journal of states
// (ticket 02) apart from the call, the start of a compaction from the journal, the numbers of a section from the
// journal's `result`, the mark `quiet` from the events of worfy-stuck-agents, and a turn with no journal.
import { describe, expect, it } from 'vitest'
import { agentTurns, type TurnJournal } from '../../src/shared/agent-turn/model'
import { timeSpent, waitedIn } from '../../src/shared/agent-turn/time'
import type { AgentEvent } from '../../src/shared/agent/events'

const T0 = Date.UTC(2026, 11, 1, 10, 0, 0)
const s = (seconds: number): number => T0 + seconds * 1000
const min = (minutes: number): number => s(minutes * 60)

const prompt = (text: string, at: number): AgentEvent => ({ type: 'notice', kind: 'user', text, at })
const use = (id: string, name: string, input: unknown, at: number): AgentEvent => ({ type: 'tool_use', id, name, input, parentToolUseId: null, messageId: `m-${id}`, at })
const done = (toolUseId: string, at: number, isError = false): AgentEvent => ({ type: 'tool_result', toolUseId, content: 'ok', isError, parentToolUseId: null, at })
const say = (text: string, at: number): AgentEvent => ({ type: 'text', text, messageId: `t-${at}`, parentToolUseId: null, synthetic: false, at })
const started = (taskId: string, toolUseId: string, at: number): AgentEvent => ({ type: 'subagent', phase: 'started', taskId, toolUseId, description: 'Map the parser', subagentType: 'Explore', status: null, summary: null, isBackgrounded: true, at })
const finished = (taskId: string, toolUseId: string, at: number): AgentEvent => ({ type: 'subagent', phase: 'finished', taskId, toolUseId, description: null, subagentType: null, status: 'completed', summary: null, at })
const compacted = (at: number): AgentEvent => ({ type: 'notice', kind: 'notification', text: 'Context compacted', at })
const quiet = (quietSince: number | null, at: number): AgentEvent => ({ type: 'quiet', quietSince, at })

const journal = (given: Partial<TurnJournal> = {}): TurnJournal => ({ since: T0 - 60_000, waits: [], results: [], compacting: [], ...given })
const tokens = { input: 10, output: 2000, cacheCreation: 5000, cacheRead: 100_000 }

/** The parts of the strip as `kind ms`, in their fixed order. */
const parts = (events: AgentEvent[], options: Parameters<typeof agentTurns>[1] = {}): Record<string, number> => {
  const turn = agentTurns(events, options)[0]!
  return Object.fromEntries(timeSpent(turn).parts.map((part) => [part.kind, part.ms]))
}

describe('the strip «Where time went» of a turn', () => {
  it('gives the share of the tools, the model, the Subagents, the wait for the person and compaction on a turn', () => {
    const events: AgentEvent[] = [
      prompt('fix the parser', s(0)),
      // The model thinks 2 s, then a Read of 1 s.
      use('r1', 'Read', { file_path: 'src/a.ts' }, s(2)),
      done('r1', s(3)),
      // A background Subagent from 4 s to 64 s; meanwhile a Bash of 10 s.
      use('agent1', 'Agent', { description: 'Map the parser' }, s(4)),
      started('task-1', 'agent1', s(4)),
      done('agent1', s(4)),
      use('b1', 'Bash', { command: 'pnpm test' }, s(5)),
      done('b1', s(15)),
      say('Waiting for the map.', s(16)),
      // Its report starts the next section; a compaction of 20 s in it.
      finished('task-1', 'agent1', s(64)),
      say('The map is in.', s(65)),
      { type: 'status', status: 'compacting', permissionMode: null, at: s(70) },
      compacted(s(90)),
      say('Done.', s(100)),
    ]
    const spent = timeSpent(agentTurns(events)[0]!)
    expect(spent.parts.map((part) => part.kind)).toEqual(['tools', 'model', 'subagents', 'wait', 'compaction'])
    expect(Object.fromEntries(spent.parts.map((part) => [part.kind, part.ms]))).toEqual({
      // Read 1 s, Bash 10 s; the call that started the Subagent is the Subagent's.
      tools: 11_000,
      // 0–2, 3–5 and 15–16 in the first section — a background Subagent runs meanwhile, but the Agent works —; 64–70
      // and 90–100 in the second.
      model: 2000 + 2000 + 1000 + 6000 + 10_000,
      // 16–64: between the sections, the turn waits for the Subagent alone.
      subagents: 48_000,
      wait: 0,
      compaction: 20_000,
    })
    expect(spent.totalMs).toBe(100_000)
  })

  it('the call of a foreground Subagent is the Subagent\'s time, not the model\'s', () => {
    const events: AgentEvent[] = [
      prompt('look it up', s(0)),
      use('agent1', 'Agent', { description: 'Look it up' }, s(1)),
      { ...started('task-1', 'agent1', s(1)), isBackgrounded: false } as AgentEvent,
      finished('task-1', 'agent1', s(31)),
      done('agent1', s(31)),
      say('Found.', s(32)),
    ]
    expect(parts(events)).toEqual({ tools: 0, model: 2000, subagents: 30_000, wait: 0, compaction: 0 })
  })

  it('a turn with no time — no events with times — spends none', () => {
    expect(timeSpent(agentTurns([{ type: 'notice', kind: 'user', text: 'hi' }])[0]!)).toEqual({ totalMs: 0, parts: [
      { kind: 'tools', ms: 0 },
      { kind: 'model', ms: 0 },
      { kind: 'subagents', ms: 0 },
      { kind: 'wait', ms: 0 },
      { kind: 'compaction', ms: 0 },
    ] })
  })
})

describe('the wait for the person from the journal', () => {
  // The turn of history 1: 40 minutes, 25 of which `git push` waited for the person's permission.
  const push = [prompt('ship it', min(0)), use('p1', 'Bash', { command: 'git push origin main' }, min(10)), done('p1', min(35) + 2000), say('Pushed.', min(40))]
  const wait = { start: min(10) + 500, end: min(35) + 500, toolUseId: 'p1' }

  it('is apart from the call it held: `git push` spent 2 s of its own and 25 minutes waiting for you', () => {
    const turn = agentTurns(push, { journal: journal({ waits: [wait] }) })[0]!
    const call = turn.sections[0]!.calls[0]!
    expect(turn.sections[0]!.waits).toEqual([wait])
    expect(waitedIn(call, turn.sections[0]!.waits)).toBe(25 * 60_000)
    expect(parts(push, { journal: journal({ waits: [wait] }) })).toMatchObject({ tools: 2000, wait: 25 * 60_000 })
  })

  it('without the journal, the same call is 25 minutes of tools', () => {
    expect(parts(push)).toMatchObject({ tools: 25 * 60_000 + 2000, wait: 0 })
  })

  it('a wait outside the call takes nothing off it: each wait counts only its overlap with the call', () => {
    const call = { id: 'c1', start: 10, end: 20 }
    expect(waitedIn(call, [{ start: 0, end: 5, toolUseId: 'c1' }, { start: 12, end: 18, toolUseId: 'c1' }])).toBe(6)
    expect(waitedIn(call, [{ start: 25, end: null, toolUseId: 'c1' }])).toBe(0)
  })

  it('a wait that names another call takes nothing off this one, though it lies inside it', () => {
    const call = { id: 'c1', start: 10, end: 20 }
    expect(waitedIn(call, [{ start: 12, end: 18, toolUseId: 'c2' }])).toBe(0)
    expect(waitedIn({ id: 'c1', start: 10, end: null }, [{ start: 12, end: null, toolUseId: 'c2' }], 30)).toBe(0)
  })

  it('a call still running with a wait still open (the live turn, ticket 06): the wait counts up to `now`, and nothing yet without it — never Infinity', () => {
    const running = { id: 'c1', start: 10, end: null }
    expect(waitedIn(running, [{ start: 12, end: null, toolUseId: 'c1' }], 30)).toBe(18)
    expect(waitedIn(running, [{ start: 12, end: null, toolUseId: 'c1' }])).toBe(0)
    expect(waitedIn(running, [{ start: 0, end: 5, toolUseId: 'c1' }, { start: 12, end: 16, toolUseId: 'c1' }])).toBe(4)
  })

  it('a wait still open goes on to the end of the turn', () => {
    const open = agentTurns(push.slice(0, 2), { journal: journal({ waits: [{ ...wait, end: null }] }) })[0]!
    const spent = timeSpent(open, min(20))
    expect(spent.parts.find((part) => part.kind === 'wait')?.ms).toBe(10 * 60_000 - 500)
  })
})

describe('compaction from the journal', () => {
  it('a compaction in a file starts at the journal\'s `status` compacting before its line', () => {
    const events = [prompt('go on', s(0)), say('Working.', s(5)), compacted(s(65)), say('Done.', s(70))]
    expect(agentTurns(events)[0]!.compactions).toEqual([{ start: s(65), end: s(65) }])
    const turn = agentTurns(events, { journal: journal({ compacting: [s(-30), s(6)] }) })[0]!
    expect(turn.compactions).toEqual([{ start: s(6), end: s(65) }])
    expect(timeSpent(turn).parts.find((part) => part.kind === 'compaction')?.ms).toBe(59_000)
  })
})

describe('the numbers of a section from the journal', () => {
  it('each section gets the duration, the tokens and the cost of its `result`', () => {
    const events: AgentEvent[] = [
      prompt('map it', s(0)),
      use('agent1', 'Agent', { description: 'Map' }, s(1)),
      started('task-1', 'agent1', s(1)),
      done('agent1', s(1)),
      say('Waiting.', s(3)),
      finished('task-1', 'agent1', s(60)),
      say('Done.', s(62)),
      prompt('next', s(120)),
    ]
    const results = [
      { at: s(3.5), durationMs: 3400, numTurns: 2, tokens, costUsd: 0.25 },
      { at: s(62.5), durationMs: 2300, numTurns: 1, tokens: { ...tokens, output: 100 }, costUsd: 0.05 },
      { at: s(121), durationMs: 900, numTurns: 1, tokens, costUsd: 0.01 },
    ]
    const [first, second] = agentTurns(events, { journal: journal({ results }) })
    expect(first!.journal).toBe(true)
    expect(first!.sections.map((section) => section.numbers)).toEqual([
      { durationMs: 3400, numTurns: 2, tokens, costUsd: 0.25 },
      { durationMs: 2300, numTurns: 1, tokens: { ...tokens, output: 100 }, costUsd: 0.05 },
    ])
    expect(second!.sections[0]!.numbers).toEqual({ durationMs: 900, numTurns: 1, tokens, costUsd: 0.01 })
  })

  it('several `result`s of one section add up: a report taken into the turn that ran', () => {
    const results = [
      { at: s(2), durationMs: 1000, numTurns: 1, tokens, costUsd: 0.1 },
      { at: s(4), durationMs: 2000, numTurns: 2, tokens: { input: 1, output: 2, cacheCreation: 3, cacheRead: 4 }, costUsd: 0.05 },
    ]
    const turn = agentTurns([prompt('go', s(0)), say('a', s(1)), say('b', s(3))], { journal: journal({ results }) })[0]!
    expect(turn.sections[0]!.numbers).toEqual({ durationMs: 3000, numTurns: 3, tokens: { input: 11, output: 2002, cacheCreation: 5003, cacheRead: 100_004 }, costUsd: 0.15000000000000002 })
  })
})

describe('the mark `quiet` on the Agent', () => {
  it('takes the quiet stretches of the turn from the events `quiet`', () => {
    const events = [prompt('go', s(0)), use('b1', 'Bash', { command: 'pnpm test' }, s(1)), quiet(s(1), s(601)), quiet(s(1), s(661)), quiet(null, s(900)), done('b1', s(900)), quiet(s(950), s(1550))]
    expect(agentTurns(events)[0]!.quiet).toEqual([
      { start: s(1), end: s(900) },
      { start: s(950), end: null },
    ])
  })

  it('in a file, 10 minutes with no record is quiet — not while a Subagent of the turn runs, nor across a compaction', () => {
    const events: AgentEvent[] = [
      prompt('go', s(0)),
      // 11 minutes in a Bash: quiet.
      use('b1', 'Bash', { command: 'pnpm test' }, s(1)),
      done('b1', s(661)),
      // A background Subagent from 662 s; 11 minutes with no record of the Agent while it works: no quiet.
      use('agent1', 'Agent', { description: 'Map' }, s(662)),
      started('task-1', 'agent1', s(662)),
      done('agent1', s(662)),
      say('Waiting.', s(663)),
      say('Still waiting.', s(1323)),
      // Its report starts the next section; 20 minutes of the model with no record after it: quiet.
      finished('task-1', 'agent1', s(1400)),
      say('Got it.', s(2600)),
      // A compaction line after 11 minutes with no record: the gap is the compaction's.
      compacted(s(3260)),
      say('Done.', s(3261)),
    ]
    expect(agentTurns(events, { journal: journal({ compacting: [s(2601)] }) })[0]!.quiet).toEqual([
      { start: s(1), end: s(661) },
      { start: s(1400), end: s(2600) },
    ])
    // Without the journal the gaps may be waits for the person: none is called quiet.
    expect(agentTurns(events)[0]!.quiet).toEqual([])
  })
})

describe('a turn with no journal', () => {
  it('has no waits and no numbers, and says it has no journal', () => {
    const turn = agentTurns([prompt('go', s(0)), use('r1', 'Read', { file_path: 'a.ts' }, s(1)), done('r1', s(2))])[0]!
    expect(turn.journal).toBe(false)
    expect(turn.waits).toEqual([])
    expect(turn.sections[0]!.numbers).toBeNull()
  })

  it('a journal that starts after the turn — a Session from before it, resumed — is no journal of that turn', () => {
    const events = [prompt('old', s(0)), say('ok', s(1)), prompt('new', s(600)), say('ok', s(601))]
    const [old, resumed] = agentTurns(events, { journal: journal({ since: s(500) }) })
    expect(old!.journal).toBe(false)
    expect(resumed!.journal).toBe(true)
  })
})
