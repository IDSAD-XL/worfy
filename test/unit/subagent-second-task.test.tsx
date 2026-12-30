// A Subagent set working again under the id it had (worfy-polish ticket 601): Codex names a Subagent by its thread, so a
// `followup_task` brings a second `started` of the same task. Whoever reads the events of a Session has it at work again
// from there, whichever way its first task ended, and its second task ends as its own end says.
import { describe, expect, it } from 'vitest'
import { treeOf } from '../../src/renderer/claude-home/subagents'
import { agentStatusOf } from '../../src/renderer/session/agent-status'
import { foldTranscript } from '../../src/renderer/session/fold'
import { agentTurns } from '../../src/shared/agent-turn/model'
import { emptyTaskFold, foldTaskEvent, liveTasks } from '../../src/shared/agent/background-tasks'
import type { AgentEvent } from '../../src/shared/agent/events'

const SUB = 'thr_sub'
type Subagent = Extract<AgentEvent, { type: 'subagent' }>
const started: Subagent = { type: 'subagent', phase: 'started', taskId: SUB, toolUseId: SUB, description: 'parser', subagentType: null, status: null, summary: null, taskType: 'local_agent' }
const finished = (status: string, summary: string | null = null): Subagent => ({ ...started, phase: 'finished', status, summary })
const prompt = (text: string): AgentEvent => ({ type: 'notice', kind: 'user', text })
const step: AgentEvent = { type: 'tool_use', id: 'cmd_2', name: 'commandExecution', input: { command: 'pnpm test' }, parentToolUseId: SUB }
const result: AgentEvent = {
  type: 'result',
  subtype: 'interrupted',
  isError: false,
  error: null,
  text: null,
  costUsd: 0,
  durationMs: 1,
  numTurns: 1,
  usage: { inputTokens: 1, outputTokens: 1, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
  terminalReason: null,
  interrupted: true,
}
const timed = (events: readonly AgentEvent[]): AgentEvent[] => events.map((event, index) => ({ ...event, at: 1_793_000_000_000 + index * 1000 }))

describe.each<[string, AgentEvent[]]>([
  ['its first task completed, and a call of the same turn gave it the second', [prompt('Fix it'), started, finished('completed', 'Fixed'), started]],
  ['an Interrupt stopped its first task, and the next turn gave it the second', [prompt('Fix it'), started, finished('stopped', 'Stopped'), result, prompt('Go on'), started]],
])('a second task of a Subagent: %s', (_name, first) => {
  const again = timed([...first, step])
  const over = timed([...first, step, finished('failed', 'The tests fail')])

  /** The row of the transcript: one, whatever the number of its tasks. */
  const row = (events: readonly AgentEvent[]) => {
    const rows = foldTranscript(events).flatMap((item) => (item.kind === 'subagent' ? [item.run] : []))
    expect(rows).toHaveLength(1)
    return rows[0]!
  }

  it('its row works again, with no word of the end before, and ends as the second task did', () => {
    expect(row(again)).toMatchObject({ status: null, summary: null })
    expect(row(again).endedAt).toBeUndefined()
    expect(row(over)).toMatchObject({ status: 'failed', summary: 'The tests fail', endedAt: over.at(-1)?.at })
  })

  it('the Agents section takes nothing from these events: main builds the tree of a Codex Session', () => {
    for (const events of [again, over]) expect(treeOf(undefined, events)).toEqual([])
  })

  it('its lane in the Sequence is open again', () => {
    const lane = (events: readonly AgentEvent[]) => agentTurns(events, { vendor: 'codex' }).flatMap((turn) => turn.subagents)
    expect(lane(again)).toMatchObject([{ taskId: SUB, status: null, end: null }])
    expect(lane(over)).toMatchObject([{ taskId: SUB, status: 'failed', end: over.at(-1)?.at }])
  })

  it('its status line stands again, and it counts among the background tasks once it is one', () => {
    expect([...agentStatusOf(again).subagents.keys()]).toEqual([SUB])
    expect(agentStatusOf(again).ended.has(SUB)).toBe(false)
    expect(agentStatusOf(over).ended.has(SUB)).toBe(true)
    const tasks = (events: readonly AgentEvent[]) => liveTasks(events.reduce(foldTaskEvent, emptyTaskFold())).map(({ taskId }) => taskId)
    const backgrounded: AgentEvent = { type: 'task_activity', taskId: SUB, backgrounded: true }
    expect(tasks([...again, backgrounded])).toEqual([SUB])
    expect(tasks([...again, backgrounded, finished('completed')])).toEqual([])
  })
})
